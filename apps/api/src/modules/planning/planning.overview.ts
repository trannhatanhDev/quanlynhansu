/** Màn hình quản lý quy hoạch: xem theo chức vụ, theo người, tổng hợp, chức vụ thiếu người kế cận. */
import {
  ACTIVE_PLANNING_STATUSES,
  DEFAULT_MIN_SUCCESSORS,
  PLANNING_STATUS_LABELS,
  defaultTermId,
  lacksSuccessor,
  type PlanningPositionRow,
  type PlanningRowDto,
  type PlanningStatusCode,
  type PlanningSummary,
} from '@qlns/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { Actor } from '../../lib/context.js';
import { toIso, toIsoOrNull } from '../../lib/date.js';
import { expandUnits } from '../auth/access.js';
import { viewableWhere } from '../persons/persons.service.js';

export interface PlanningFilters {
  termId?: number;
  unitId?: number;
  positionId?: number;
  status?: PlanningStatusCode;
  q?: string;
}

export async function minSuccessors(prisma: PrismaClient): Promise<number> {
  const row = await prisma.setting.findUnique({ where: { key: 'planning.min_successors' } });
  return typeof row?.value === 'number' ? row.value : DEFAULT_MIN_SUCCESSORS;
}

/** Nhiệm kỳ dùng để xem: nhiệm kỳ được chọn, nếu không chọn thì nhiệm kỳ mặc định. */
export async function resolveTerm(prisma: PrismaClient, termId: number | undefined) {
  if (termId) return termId;
  const terms = await prisma.planningTerm.findMany({ where: { deletedAt: null } });
  return defaultTermId(terms, Number(new Date().getFullYear()));
}

async function unitIds(prisma: PrismaClient, unitId: number | undefined) {
  if (!unitId) return undefined;
  const units = await prisma.unit.findMany({
    where: { deletedAt: null },
    select: { id: true, parentId: true },
  });
  return [...expandUnits([unitId], units)];
}

async function planningWhere(
  prisma: PrismaClient,
  actor: Actor,
  filters: PlanningFilters,
  termId: number | null,
): Promise<Prisma.PlanningWhereInput> {
  const units = await unitIds(prisma, filters.unitId);
  return {
    deletedAt: null,
    ...(termId && { termId }),
    ...(filters.positionId && { positionId: filters.positionId }),
    ...(filters.status && { status: filters.status }),
    ...(units && { unitId: { in: units } }),
    person: {
      AND: [
        viewableWhere(actor),
        { deactivatedAt: null },
        ...(filters.q ? [{ fullName: { contains: filters.q } }] : []),
      ],
    },
  };
}

const include = { person: true, position: true, unit: true, term: true } as const;

export async function listByPerson(
  prisma: PrismaClient,
  actor: Actor,
  filters: PlanningFilters,
): Promise<PlanningRowDto[]> {
  const termId = await resolveTerm(prisma, filters.termId);
  const rows = await prisma.planning.findMany({
    where: await planningWhere(prisma, actor, filters, termId),
    include,
    orderBy: [{ position: { name: 'asc' } }, { person: { fullName: 'asc' } }],
  });
  const [files, active] = await Promise.all([
    prisma.storedFile.groupBy({
      by: ['ownerId'],
      where: {
        ownerType: 'PLANNING',
        deletedAt: null,
        ownerId: { in: rows.map((r) => r.id) },
      },
      _count: true,
    }),
    prisma.appointment.findMany({
      where: {
        deletedAt: null,
        status: 'ACTIVE',
        personId: { in: [...new Set(rows.map((r) => r.personId))] },
      },
      select: { personId: true, positionId: true, unitId: true },
    }),
  ]);
  return rows.map((p) => ({
    id: p.id,
    personId: p.personId,
    fullName: p.person.fullName,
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
    fileCount: files.find((f) => f.ownerId === p.id)?._count ?? 0,
    // Chỉ gợi ý khi chưa ở trạng thái "đã bổ nhiệm" và đã đang giữ đúng chức vụ, đơn vị.
    appointedMatch:
      p.status !== 'APPOINTED' &&
      active.some(
        (a) => a.personId === p.personId && a.positionId === p.positionId && a.unitId === p.unitId,
      ),
  }));
}

export async function listByPosition(
  prisma: PrismaClient,
  actor: Actor,
  filters: PlanningFilters,
): Promise<PlanningPositionRow[]> {
  const termId = await resolveTerm(prisma, filters.termId);
  const min = await minSuccessors(prisma);
  // Không lọc theo trạng thái ở đây: cần đủ dữ liệu để biết chức vụ có người kế cận hay không.
  const planned = await prisma.planning.findMany({
    where: await planningWhere(
      prisma,
      actor,
      { ...filters, status: undefined, q: undefined },
      termId,
    ),
    include,
  });
  // Người kế cận có thể công tác ở đơn vị khác: đếm trên toàn trường để không cảnh báo sai.
  const activeCounts = await prisma.planning.groupBy({
    by: ['positionId', 'unitId'],
    where: {
      deletedAt: null,
      ...(termId && { termId }),
      status: { in: [...ACTIVE_PLANNING_STATUSES] },
      person: { deletedAt: null, deactivatedAt: null },
    },
    _count: true,
  });
  const units = await unitIds(prisma, filters.unitId);
  const holders = await prisma.appointment.findMany({
    where: {
      deletedAt: null,
      status: 'ACTIVE',
      ...(filters.positionId && { positionId: filters.positionId }),
      ...(units && { unitId: { in: units } }),
      person: { AND: [viewableWhere(actor), { deactivatedAt: null }] },
    },
    include: { person: true, position: true, unit: true },
  });

  const rows = new Map<string, PlanningPositionRow>();
  const rowOf = (positionId: number, positionName: string, unitId: number, unitName: string) => {
    const k = `${positionId}:${unitId}`;
    let row = rows.get(k);
    if (!row) {
      row = {
        positionId,
        positionName,
        unitId,
        unitName,
        holders: [],
        successors: [],
        hiddenSuccessors: 0,
        gap: false,
      };
      rows.set(k, row);
    }
    return row;
  };
  for (const a of holders) {
    rowOf(a.positionId, a.position.name, a.unitId, a.unit.name).holders.push({
      personId: a.personId,
      fullName: a.person.fullName,
      endDate: toIso(a.endDate),
    });
  }
  for (const p of planned) {
    rowOf(p.positionId, p.position.name, p.unitId, p.unit.name).successors.push({
      planningId: p.id,
      personId: p.personId,
      fullName: p.person.fullName,
      status: p.status,
      decisionNo: p.decisionNo,
      decisionSymbol: p.decisionSymbol,
      decisionDate: toIsoOrNull(p.decisionDate),
    });
  }
  const result = [...rows.values()];
  for (const row of result) {
    const visible = row.successors.filter((s) => ACTIVE_PLANNING_STATUSES.includes(s.status));
    const total =
      activeCounts.find((c) => c.positionId === row.positionId && c.unitId === row.unitId)
        ?._count ?? 0;
    row.hiddenSuccessors = Math.max(0, total - visible.length);
    row.gap = lacksSuccessor(row.holders.length, total, min);
  }
  return result.sort(
    (a, b) =>
      Number(b.gap) - Number(a.gap) ||
      a.positionName.localeCompare(b.positionName, 'vi') ||
      a.unitName.localeCompare(b.unitName, 'vi'),
  );
}

export async function summary(
  prisma: PrismaClient,
  actor: Actor,
  filters: PlanningFilters,
): Promise<PlanningSummary> {
  const termId = await resolveTerm(prisma, filters.termId);
  const [list, positions, min] = await Promise.all([
    listByPerson(prisma, actor, { ...filters, termId: termId ?? undefined }),
    listByPosition(prisma, actor, { ...filters, termId: termId ?? undefined, status: undefined }),
    minSuccessors(prisma),
  ]);
  return {
    termId,
    total: list.length,
    byStatus: (Object.keys(PLANNING_STATUS_LABELS) as PlanningStatusCode[]).map((status) => ({
      status,
      count: list.filter((p) => p.status === status).length,
    })),
    gaps: positions.filter((p) => p.gap).length,
    positions: positions.filter((p) => p.holders.length > 0).length,
    minSuccessors: min,
  };
}
