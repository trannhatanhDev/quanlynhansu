import type { PlanningDto, PlanningInput } from '@qlns/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import type { Actor } from '../../lib/context.js';
import { toDate, toIsoOrNull } from '../../lib/date.js';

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
