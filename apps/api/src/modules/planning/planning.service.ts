import type { PlanningDto, PlanningInput, PlanningUpdateInput } from '@qlns/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import type { Actor } from '../../lib/context.js';
import { toDate, toIsoOrNull } from '../../lib/date.js';
import { findEditable } from '../persons/persons.service.js';

type Db = Prisma.TransactionClient;

/** Thêm quy hoạch cho một người; chức vụ, đơn vị, nhiệm kỳ phải tồn tại và còn dùng. */
export async function createPlanning(
  db: Db,
  actor: Actor,
  personId: number,
  input: PlanningInput,
): Promise<number> {
  if (!actor.permissions.has('planning:write')) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thêm, sửa quy hoạch.');
  }
  const [position, unit, term] = await Promise.all([
    db.position.findFirst({ where: { id: input.positionId, deletedAt: null, active: true } }),
    db.unit.findFirst({ where: { id: input.unitId, deletedAt: null } }),
    db.planningTerm.findFirst({ where: { id: input.termId, deletedAt: null, active: true } }),
  ]);
  if (!position) throw new AppError(400, 'UNKNOWN_POSITION', 'Chức vụ quy hoạch không hợp lệ.');
  if (!unit) throw new AppError(400, 'UNKNOWN_UNIT', 'Đơn vị quy hoạch không tồn tại.');
  if (!term) throw new AppError(400, 'UNKNOWN_TERM', 'Nhiệm kỳ quy hoạch không hợp lệ.');
  await assertNotDuplicate(db, personId, input);
  const created = await db.planning.create({
    data: {
      personId,
      positionId: input.positionId,
      unitId: input.unitId,
      termId: input.termId,
      decisionNo: input.decisionNo,
      decisionSymbol: input.decisionSymbol,
      decisionDate: input.decisionDate ? toDate(input.decisionDate) : null,
    },
  });
  await audit(db, {
    userId: actor.userId,
    action: 'create',
    resource: 'planning',
    resourceId: created.id,
    detail: { personId, positionId: input.positionId, termId: input.termId },
    ip: actor.ip,
  });
  return created.id;
}

/** Cùng người, chức vụ, đơn vị, nhiệm kỳ chỉ có một bản ghi quy hoạch. */
async function assertNotDuplicate(
  db: Db,
  personId: number,
  input: PlanningInput,
  exceptId?: number,
) {
  const duplicate = await db.planning.findFirst({
    where: {
      personId,
      positionId: input.positionId,
      unitId: input.unitId,
      termId: input.termId,
      deletedAt: null,
      ...(exceptId && { id: { not: exceptId } }),
    },
  });
  if (duplicate) {
    throw new AppError(
      409,
      'DUPLICATE',
      'Đã có quy hoạch này trong hồ sơ (cùng chức vụ, đơn vị, nhiệm kỳ).',
    );
  }
}

async function assertRefs(
  db: Db,
  input: PlanningInput,
  keep?: { termId: number; positionId: number },
) {
  const [position, unit, term] = await Promise.all([
    db.position.findFirst({ where: { id: input.positionId, deletedAt: null } }),
    db.unit.findFirst({ where: { id: input.unitId, deletedAt: null } }),
    db.planningTerm.findFirst({ where: { id: input.termId, deletedAt: null } }),
  ]);
  // Bản ghi cũ giữ được chức vụ, nhiệm kỳ đã ngừng dùng; chọn mới thì phải còn dùng.
  if (!position || (!position.active && position.id !== keep?.positionId)) {
    throw new AppError(400, 'UNKNOWN_POSITION', 'Chức vụ quy hoạch không hợp lệ.');
  }
  if (!unit) throw new AppError(400, 'UNKNOWN_UNIT', 'Đơn vị quy hoạch không tồn tại.');
  if (!term || (!term.active && term.id !== keep?.termId)) {
    throw new AppError(400, 'UNKNOWN_TERM', 'Nhiệm kỳ quy hoạch không hợp lệ.');
  }
}

function requireWrite(actor: Actor) {
  if (!actor.permissions.has('planning:write')) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thêm, sửa quy hoạch.');
  }
}

/** Quy hoạch thuộc người mà người dùng được sửa (đúng phạm vi đơn vị). */
export async function findEditablePlanning(db: Db, actor: Actor, id: number) {
  const row = await db.planning.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy quy hoạch.');
  await findEditable(db, actor, row.personId);
  return row;
}

export async function updatePlanning(db: Db, actor: Actor, id: number, input: PlanningUpdateInput) {
  requireWrite(actor);
  const row = await findEditablePlanning(db, actor, id);
  await assertRefs(db, input, row);
  await assertNotDuplicate(db, row.personId, input, id);
  await db.planning.update({
    where: { id },
    data: {
      positionId: input.positionId,
      unitId: input.unitId,
      termId: input.termId,
      decisionNo: input.decisionNo,
      decisionSymbol: input.decisionSymbol,
      decisionDate: input.decisionDate ? toDate(input.decisionDate) : null,
      status: input.status,
    },
  });
  await audit(db, {
    userId: actor.userId,
    action: 'update',
    resource: 'planning',
    resourceId: id,
    detail: { status: input.status, previousStatus: row.status },
    ip: actor.ip,
  });
}

export async function deletePlanning(db: Db, actor: Actor, id: number) {
  requireWrite(actor);
  await findEditablePlanning(db, actor, id);
  await db.planning.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(db, {
    userId: actor.userId,
    action: 'delete',
    resource: 'planning',
    resourceId: id,
    ip: actor.ip,
  });
}

export async function listPlannings(db: Db, personId: number): Promise<PlanningDto[]> {
  const rows = await db.planning.findMany({
    where: { personId, deletedAt: null },
    include: { position: true, unit: true, term: true },
    orderBy: [{ term: { fromYear: 'desc' } }, { id: 'desc' }],
  });
  return rows.map((p) => ({
    id: p.id,
    positionId: p.positionId,
    positionName: p.position.name,
    unitId: p.unitId,
    unitName: p.unit.name,
    termId: p.termId,
    termName: p.term.name,
    decisionNo: p.decisionNo,
    decisionSymbol: p.decisionSymbol,
    decisionDate: toIsoOrNull(p.decisionDate),
    status: p.status,
  }));
}
