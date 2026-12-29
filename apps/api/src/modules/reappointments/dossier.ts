/** Thành phần hồ sơ theo Điều 34 Nghị định 259/2026/NĐ-CP: danh mục và ghi nhận theo từng quy trình. */
import {
  DECISION_STEP,
  checklistItemSchema,
  evaluateDossierItem,
  type CaseStatusCode,
  type CaseTypeCode,
  type ChecklistItemDto,
  type DossierEntryInput,
  type DossierItemDto,
} from '@qlns/shared';
import { Router } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { todayIso, toIsoOrNull } from '../../lib/date.js';
import { requirePermission } from '../../middleware/auth.js';

type Db = Prisma.TransactionClient;

interface DossierCase {
  type: CaseTypeCode;
  status: CaseStatusCode;
  steps: { stepNo: number; outputDate: Date | null }[];
  checklist: { itemId: number; provided: boolean; issuedDate: Date | null; note: string | null }[];
}

/** Mục đang dùng, cùng mục đã ngừng dùng mà quy trình này từng ghi nhận. */
export async function caseDossier(db: Db, row: DossierCase): Promise<DossierItemDto[]> {
  return dossierOf(await dossierItems(db), row);
}

/** Danh mục thành phần, gồm cả mục đã ngừng dùng (quy trình cũ có thể còn ghi nhận). */
export const dossierItems = (db: Db) =>
  db.checklistItem.findMany({
    where: { deletedAt: null },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });

/** Như `caseDossier` nhưng dùng danh mục đã đọc sẵn, để xét nhiều quy trình một lần. */
export function dossierOf(
  catalog: Awaited<ReturnType<typeof dossierItems>>,
  row: DossierCase,
  today = todayIso(),
): DossierItemDto[] {
  const items = catalog.filter((i) => i.active || row.checklist.some((c) => c.itemId === i.id));
  // Quy trình đã xong thì xét tại ngày quyết định, nếu không giấy tờ cũ nào cũng thành hết hiệu lực.
  const decided = row.steps.find((s) => s.stepNo === DECISION_STEP)?.outputDate ?? null;
  const reviewDate = (row.status === 'COMPLETED' && toIsoOrNull(decided)) || today;
  return items.map((item) => {
    const entry = row.checklist.find((c) => c.itemId === item.id);
    const provided = entry?.provided ?? false;
    const issuedDate = toIsoOrNull(entry?.issuedDate ?? null);
    return {
      itemId: item.id,
      name: item.name,
      description: item.description,
      validityMonths: item.validityMonths,
      provided,
      issuedDate,
      note: entry?.note ?? null,
      ...evaluateDossierItem({
        provided,
        issuedDate,
        validityMonths: item.validityMonths,
        optional: row.type === 'REAPPOINT' && item.optionalOnReappoint,
        reviewDate,
      }),
    };
  });
}

export async function saveDossierEntry(
  db: Db,
  caseId: number,
  itemId: number,
  input: DossierEntryInput,
) {
  if (!(await db.checklistItem.findFirst({ where: { id: itemId, deletedAt: null } }))) {
    throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy thành phần hồ sơ.');
  }
  if (input.issuedDate && input.issuedDate > todayIso()) {
    throw new AppError(400, 'INVALID_DATE', 'Ngày lập không được sau ngày hôm nay.');
  }
  const data = {
    provided: input.provided,
    issuedDate: input.issuedDate ? new Date(`${input.issuedDate}T00:00:00Z`) : null,
    note: input.note,
  };
  await db.caseChecklistItem.upsert({
    where: { caseId_itemId: { caseId, itemId } },
    update: data,
    create: { caseId, itemId, ...data },
  });
}

const select = {
  id: true,
  code: true,
  name: true,
  description: true,
  validityMonths: true,
  optionalOnReappoint: true,
  sortOrder: true,
  active: true,
} as const;

export function checklistItemRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('catalog:manage');
  const assertCodeFree = async (code: string, id?: number) => {
    const clash = await prisma.checklistItem.findFirst({
      where: { code, ...(id && { id: { not: id } }) },
    });
    if (clash) throw new AppError(409, 'DUPLICATE', 'Mã thành phần hồ sơ đã tồn tại.');
  };

  router.get('/', manage, async (_req, res) => {
    const rows = await prisma.checklistItem.findMany({
      where: { deletedAt: null },
      select,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    res.json(rows satisfies ChecklistItemDto[]);
  });

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = checklistItemSchema.parse(req.body);
    await assertCodeFree(data.code);
    const row = await prisma.checklistItem.create({ data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'checklist_item',
      resourceId: row.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(row);
  });

  // Không có xoá: thành phần không dùng nữa thì ngừng sử dụng.
  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = checklistItemSchema.parse(req.body);
    if (!(await prisma.checklistItem.findFirst({ where: { id, deletedAt: null } }))) {
      throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy thành phần hồ sơ.');
    }
    await assertCodeFree(data.code, id);
    const row = await prisma.checklistItem.update({ where: { id }, data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'checklist_item',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(row);
  });

  return router;
}
