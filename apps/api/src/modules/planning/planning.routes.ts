import {
  PLANNING_STATUS_LABELS,
  planningSchema,
  planningTermSchema,
  planningUpdateSchema,
  type PlanningTermDto,
} from '@qlns/shared';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { storeUploads } from '../files/files.routes.js';
import { receiveFiles } from '../files/upload.js';
import { findEditable, findViewable } from '../persons/persons.service.js';
import { buildImportTemplate, exportPlannings, importPlannings } from './planning.excel.js';
import {
  listByPerson,
  listByPosition,
  summary,
  type PlanningFilters,
} from './planning.overview.js';
import {
  createPlanning,
  deletePlanning,
  findEditablePlanning,
  listPlannings,
  updatePlanning,
} from './planning.service.js';

const select = { id: true, name: true, fromYear: true, toYear: true, active: true } as const;

export function planningTermRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('planning_term:manage');

  router.get('/', async (_req, res) => {
    const rows = await prisma.planningTerm.findMany({
      where: { deletedAt: null },
      select,
      orderBy: [{ fromYear: 'desc' }, { id: 'desc' }],
    });
    res.json(rows satisfies PlanningTermDto[]);
  });

  const assertNameFree = async (name: string, exceptId?: number) => {
    const clash = await prisma.planningTerm.findFirst({
      where: { name, deletedAt: null, ...(exceptId && { id: { not: exceptId } }) },
    });
    if (clash) throw new AppError(409, 'DUPLICATE', 'Nhiệm kỳ quy hoạch này đã có trong danh mục.');
  };

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = planningTermSchema.parse(req.body);
    await assertNameFree(data.name);
    const row = await prisma.planningTerm.create({ data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'planning_term',
      resourceId: row.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(row);
  });

  // Không có xoá: nhiệm kỳ không dùng nữa thì ngừng sử dụng.
  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = planningTermSchema.parse(req.body);
    if (!(await prisma.planningTerm.findFirst({ where: { id, deletedAt: null } }))) {
      throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy nhiệm kỳ quy hoạch.');
    }
    await assertNameFree(data.name, id);
    const row = await prisma.planningTerm.update({ where: { id }, data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'planning_term',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(row);
  });

  return router;
}

/** Quy hoạch là dữ liệu nhạy cảm: chỉ người có quyền xem quy hoạch; ghi nhật ký cả thao tác xem. */
export function planningRoutes(ctx: AppContext): Router {
  const { prisma } = ctx;
  const router = Router();

  router.get('/', requirePermission('planning:view'), async (req, res) => {
    const actor = actorOf(req);
    const personId = idParam(req.query.personId);
    await findViewable(prisma, actor, personId);
    await audit(prisma, {
      userId: actor.userId,
      action: 'view',
      resource: 'planning',
      resourceId: personId,
      ip: actor.ip,
    });
    res.json(await listPlannings(prisma, personId));
  });

  const view = requirePermission('planning:view');
  const filtersOf = (query: Record<string, unknown>): PlanningFilters => {
    const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));
    const status = typeof query.status === 'string' && query.status ? query.status : undefined;
    if (status && !(status in PLANNING_STATUS_LABELS)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Trạng thái không hợp lệ.');
    }
    const filters = {
      termId: num(query.termId),
      unitId: num(query.unitId),
      positionId: num(query.positionId),
      status: status as PlanningFilters['status'],
      q: typeof query.q === 'string' && query.q.trim() ? query.q.trim().slice(0, 100) : undefined,
    };
    for (const v of [filters.termId, filters.unitId, filters.positionId]) {
      if (v !== undefined && !Number.isInteger(v)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Bộ lọc không hợp lệ.');
      }
    }
    return filters;
  };
  /** Quy hoạch là dữ liệu nhạy cảm: ghi nhật ký cả thao tác xem danh sách, xuất. */
  const logView = (actor: ReturnType<typeof actorOf>, action: string, detail: object) =>
    audit(prisma, {
      userId: actor.userId,
      action,
      resource: 'planning',
      detail: detail as never,
      ip: actor.ip,
    });

  router.get('/summary', view, async (req, res) => {
    const actor = actorOf(req);
    const filters = filtersOf(req.query);
    await logView(actor, 'view_summary', filters);
    res.json(await summary(prisma, actor, filters));
  });

  router.get('/by-position', view, async (req, res) => {
    const actor = actorOf(req);
    const filters = filtersOf(req.query);
    await logView(actor, 'view_list', { ...filters, view: 'position' });
    res.json(await listByPosition(prisma, actor, filters));
  });

  router.get('/by-person', view, async (req, res) => {
    const actor = actorOf(req);
    const filters = filtersOf(req.query);
    await logView(actor, 'view_list', { ...filters, view: 'person' });
    res.json(await listByPerson(prisma, actor, filters));
  });

  router.get('/export', view, requirePermission('file:export'), async (req, res) => {
    const actor = actorOf(req);
    const filters = filtersOf(req.query);
    const [byPerson, byPosition] = await Promise.all([
      listByPerson(prisma, actor, filters),
      listByPosition(prisma, actor, filters),
    ]);
    await logView(actor, 'export', { ...filters, rows: byPerson.length });
    res.attachment('quy-hoach.xlsx');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(await exportPlannings(byPerson, byPosition));
  });

  const write = requirePermission('planning:write');

  router.get('/import-template', write, async (_req, res) => {
    res.attachment('mau-nhap-quy-hoach.xlsx');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(await buildImportTemplate());
  });

  router.post('/import', write, receiveFiles, async (req, res) => {
    const file = (req.files as Express.Multer.File[] | undefined)?.[0];
    if (!file) throw new AppError(400, 'NO_FILE', 'Chưa chọn file.');
    res.json(await importPlannings(prisma, actorOf(req), file.buffer, req.query.commit === 'true'));
  });

  router.post('/:id/status', write, async (req, res) => {
    const { status } = z
      .object({ status: z.enum(Object.keys(PLANNING_STATUS_LABELS) as [string, ...string[]]) })
      .parse(req.body);
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const row = await findEditablePlanning(prisma, actor, id);
    await prisma.planning.update({ where: { id }, data: { status: status as never } });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update_status',
      resource: 'planning',
      resourceId: id,
      detail: { from: row.status, to: status },
      ip: actor.ip,
    });
    res.status(204).end();
  });

  // File minh chứng của bản ghi quy hoạch (quyết định phê duyệt).
  router.get('/:id/files', view, async (req, res) => {
    const actor = actorOf(req);
    const planning = await prisma.planning.findFirst({
      where: { id: idParam(req.params.id), deletedAt: null },
    });
    if (!planning) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy quy hoạch.');
    await findViewable(prisma, actor, planning.personId);
    const files = await prisma.storedFile.findMany({
      where: { ownerType: 'PLANNING', ownerId: planning.id, deletedAt: null },
      include: { uploadedBy: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      files.map((f) => ({
        id: f.id,
        originalName: f.originalName,
        mime: f.mime,
        size: f.size,
        uploadedBy: f.uploadedBy?.fullName ?? null,
        createdAt: f.createdAt.toISOString(),
      })),
    );
  });

  router.post(
    '/:id/files',
    write,
    async (req, _res, next) => {
      await findEditablePlanning(prisma, actorOf(req), idParam(req.params.id));
      next();
    },
    receiveFiles,
    async (req, res) => {
      const planning = await findEditablePlanning(prisma, actorOf(req), idParam(req.params.id));
      const count = await storeUploads(ctx, req, 'PLANNING', planning.id, planning.personId);
      res.status(201).json({ count });
    },
  );

  router.post('/', write, async (req, res) => {
    const actor = actorOf(req);
    const { personId, ...rest } = planningSchema
      .extend({ personId: z.number().int().positive() })
      .parse(req.body);
    await findEditable(prisma, actor, personId);
    const id = await prisma.$transaction((tx) => createPlanning(tx, actor, personId, rest));
    res.status(201).json({ id });
  });

  router.put('/:id', write, async (req, res) => {
    const input = planningUpdateSchema.parse(req.body);
    await prisma.$transaction((tx) =>
      updatePlanning(tx, actorOf(req), idParam(req.params.id), input),
    );
    res.status(204).end();
  });

  router.delete('/:id', write, async (req, res) => {
    await prisma.$transaction((tx) => deletePlanning(tx, actorOf(req), idParam(req.params.id)));
    res.status(204).end();
  });

  return router;
}
