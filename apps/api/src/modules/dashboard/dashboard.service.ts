import {
  actualEndDate,
  ageGroupLabel,
  ageOn,
  evaluateDeadline,
  GENDER_LABELS,
  validLevels,
  AGE_GROUPS,
  DECISION_STEP,
  displayStepNo,
  stepsOf,
  type CaseTypeCode,
  type DossierItemDto,
  type DossierState,
  type DossierSummary,
  type AlertLevelsDays,
  type AlertRow,
  type CountItem,
  type DashboardOverview,
  type TimelineItem,
  timelineGaps,
  appointmentStatusLabel,
} from '@qlns/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { inScope, MAX_ID, type Actor } from '../../lib/context.js';
import { todayIso, toIso, toIsoOrNull } from '../../lib/date.js';
import { addMonths, openBlocks } from '../../rules/eligibility.js';
import { expandUnits } from '../auth/access.js';
import { listPlannings } from '../planning/planning.service.js';
import { findViewable, viewableWhere } from '../persons/persons.service.js';
import { dossierItems, dossierOf } from '../reappointments/dossier.js';
import { eligibilityInput } from '../reappointments/eligibility-input.js';

export interface DashboardFilters {
  unitId?: number;
  positionId?: number;
  /** Chỉ lấy lần bổ nhiệm hết nhiệm kỳ trong năm này. */
  year?: number;
}

export interface DeadlineSettings {
  levels: AlertLevelsDays;
  notifyDueDays: number;
  decisionWorkingDays: number;
  holidays: string[];
  minMonthsByTerm: Record<string, number>;
}

const DEFAULTS: DeadlineSettings = {
  levels: { prepare: 180, notify: 120, urgent: 90 },
  notifyDueDays: 90,
  decisionWorkingDays: 1,
  holidays: [],
  minMonthsByTerm: { '5': 24, '3': 18 },
};

export async function loadDeadlineSettings(db: PrismaClient | Prisma.TransactionClient) {
  const rows = await db.setting.findMany({
    where: {
      key: {
        in: [
          'alert.levels_days',
          'reappointment.notify_due_days',
          'reappointment.decision_due_working_days',
          'alert.holidays',
          'retirement.min_months_by_term',
        ],
      },
    },
  });
  const value = <T>(key: string, fallback: T) =>
    (rows.find((r) => r.key === key)?.value as T) ?? fallback;
  const levels = value<AlertLevelsDays>('alert.levels_days', DEFAULTS.levels);
  return {
    // Cấu hình sai mức khẩn thì dùng mặc định thay vì cảnh báo trễ.
    levels: validLevels(levels) ? levels : DEFAULTS.levels,
    notifyDueDays: value('reappointment.notify_due_days', DEFAULTS.notifyDueDays),
    decisionWorkingDays: value(
      'reappointment.decision_due_working_days',
      DEFAULTS.decisionWorkingDays,
    ),
    holidays: value<string[]>('alert.holidays', DEFAULTS.holidays),
    minMonthsByTerm: value('retirement.min_months_by_term', DEFAULTS.minMonthsByTerm),
  } satisfies DeadlineSettings;
}

const OPEN = ['IN_PROGRESS', 'SUSPENDED'] as const;

/** Truy vấn đã loại lần dự kiến (PROPOSED) nên chỉ còn đang giữ hoặc đã kết thúc. */
type HeldStatus = 'ACTIVE' | 'ENDED';

/** Điều kiện lọc theo đơn vị, gồm cả đơn vị con. */
export async function unitsUnder(prisma: PrismaClient, unitId: number) {
  const units = await prisma.unit.findMany({
    where: { deletedAt: null },
    select: { id: true, parentId: true },
  });
  return { in: [...expandUnits([unitId], units)] };
}

export async function activeAppointments(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  extra: Prisma.AppointmentWhereInput = {},
) {
  const where: Prisma.AppointmentWhereInput = {
    deletedAt: null,
    status: 'ACTIVE',
    person: { AND: [viewableWhere(actor), { deactivatedAt: null }] },
    ...(filters.positionId && { positionId: filters.positionId }),
    ...(filters.year && {
      endDate: {
        gte: new Date(`${filters.year}-01-01T00:00:00Z`),
        lte: new Date(`${filters.year}-12-31T00:00:00Z`),
      },
    }),
    ...extra,
  };
  if (filters.unitId) where.unitId = await unitsUnder(prisma, filters.unitId);
  return prisma.appointment.findMany({
    where,
    include: {
      person: true,
      position: true,
      unit: true,
      suspensions: { where: { deletedAt: null } },
      cases: { where: { deletedAt: null, status: { in: [...OPEN] } }, include: { steps: true } },
    },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
  });
}
export type Row = Awaited<ReturnType<typeof activeAppointments>>[number];

export function toAlertRow(
  a: Row,
  today: string,
  settings: DeadlineSettings,
  actor: Actor,
): AlertRow {
  const c = a.cases[0];
  const step1 = c?.steps.find((s) => s.stepNo === 1);
  const result = evaluateDeadline({
    today,
    endDate: toIso(a.endDate),
    noticeIssued: step1?.status === 'ISSUED' || step1?.status === 'COMPLETED',
    decided: false,
    notifyDueDays: settings.notifyDueDays,
    decisionWorkingDays: settings.decisionWorkingDays,
    holidays: settings.holidays,
    levels: settings.levels,
  });
  const minMonths = settings.minMonthsByTerm[String(a.termYears)];
  const retirement = toIsoOrNull(a.person.retirementDate);
  const retirementClose =
    minMonths !== undefined &&
    retirement !== null &&
    // Nhiệm kỳ đã đến ngày nghỉ hưu thì không còn gì để kéo dài.
    retirement > toIso(a.endDate) &&
    retirement < addMonths(toIso(a.endDate), minMonths);
  return {
    appointmentId: a.id,
    personId: a.personId,
    fullName: a.person.fullName,
    positionName: a.position.name,
    unitName: a.unit.name,
    endDate: toIso(a.endDate),
    daysLeft: result.daysLeft,
    level: result.level,
    flags: [...result.flags, ...(retirementClose ? (['RETIREMENT_CLOSE'] as const) : [])],
    caseStatus: c?.status ?? null,
    currentStep: c?.currentStep ?? null,
    statusLabel: appointmentStatusLabel({
      ...a,
      status: a.status as HeldStatus,
      processing: c?.status === 'IN_PROGRESS',
    }),
    canOpen:
      !c &&
      inScope(actor, a.person.unitId) &&
      openBlocks(eligibilityInput(a, today, settings.minMonthsByTerm)).length === 0,
  };
}

/**
 * Danh sách cảnh báo: có mức cảnh báo hoặc cờ, gần hạn nhất lên trên.
 * `inProgressOnly`: mọi hồ sơ đang bổ nhiệm lại, kể cả chưa đến mốc cảnh báo (khớp thẻ số liệu).
 */
export async function alertRows(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  today = todayIso(),
  inProgressOnly = false,
): Promise<AlertRow[]> {
  const settings = await loadDeadlineSettings(prisma);
  const rows = await activeAppointments(prisma, actor, filters);
  return rows
    .map((a) => toAlertRow(a, today, settings, actor))
    .filter((r) =>
      inProgressOnly ? r.caseStatus === 'IN_PROGRESS' : r.level !== null || r.flags.length > 0,
    );
}

const tally = (values: string[], order?: string[]): CountItem[] => {
  const map = new Map<string, number>();
  for (const v of values) map.set(v, (map.get(v) ?? 0) + 1);
  const items = [...map].map(([label, count]) => ({ label, count }));
  return order
    ? order.map((label) => ({ label, count: map.get(label) ?? 0 }))
    : items.sort((x, y) => y.count - x.count || x.label.localeCompare(y.label, 'vi'));
};

/** Lần hết nhiệm kỳ từ ngày `from` đến trước ngày `to`, tính cả lần đã kết thúc; không lọc theo năm. */
export async function trendRows(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  from: string,
  to: string,
) {
  const where: Prisma.AppointmentWhereInput = {
    deletedAt: null,
    // Lần dự kiến của hồ sơ bổ nhiệm mới chưa có nhiệm kỳ thật.
    status: { not: 'PROPOSED' },
    person: { AND: [viewableWhere(actor), { deactivatedAt: null }] },
    endDate: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${to}T00:00:00Z`) },
    ...(filters.positionId && { positionId: filters.positionId }),
  };
  if (filters.unitId) where.unitId = await unitsUnder(prisma, filters.unitId);
  return prisma.appointment.findMany({
    where,
    include: { person: true, position: true, unit: true },
    orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
  });
}

async function trendPoints(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  today: string,
) {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const from = addMonths(firstOfMonth, -12);
  const rows = await trendRows(prisma, actor, filters, from, addMonths(firstOfMonth, 25));
  return Array.from({ length: 37 }, (_, i) => {
    const month = addMonths(from, i).slice(0, 7);
    const inMonth = rows.filter((r) => toIso(r.endDate).startsWith(month));
    return {
      label: `${month.slice(5)}/${month.slice(0, 4)}`,
      total: inMonth.length,
      ended: inMonth.filter((r) => r.status === 'ENDED').length,
      current: month === today.slice(0, 7),
    };
  });
}

// Nhãn nhóm dùng chung cho biểu đồ và danh sách mở từ biểu đồ, để hai nơi luôn khớp nhau.
type Person = Row['person'];
export const genderLabel = (p: Person) => (p.gender ? GENDER_LABELS[p.gender] : 'Chưa ghi');
export const ageLabel = (p: Person, today: string) =>
  p.dob ? ageGroupLabel(ageOn(toIso(p.dob), today)) : 'Chưa ghi';
export const qualificationLabel = (p: Person) => p.qualifications || 'Chưa ghi';
export const newStepLabel = (stepNo: number) => `Bước ${displayStepNo('NEW', stepNo)}`;

/** Lần bổ nhiệm của quy trình, theo phạm vi người xem và bộ lọc (không lọc theo năm hết nhiệm kỳ). */
async function caseAppointment(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
): Promise<Prisma.AppointmentWhereInput> {
  return {
    person: { AND: [viewableWhere(actor)] },
    ...(filters.positionId && { positionId: filters.positionId }),
    ...(filters.unitId && { unitId: await unitsUnder(prisma, filters.unitId) }),
  };
}

/** Quy trình hoàn thành bước Quyết định trong năm. */
export async function completedWhere(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  type: CaseTypeCode,
  year: number,
): Promise<Prisma.CaseWhereInput> {
  return {
    deletedAt: null,
    type,
    status: 'COMPLETED',
    appointment: await caseAppointment(prisma, actor, filters),
    steps: {
      some: { stepNo: DECISION_STEP, doneAt: { gte: new Date(`${year}-01-01T00:00:00Z`) } },
    },
  };
}

export async function newInProgressWhere(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
): Promise<Prisma.CaseWhereInput> {
  const appointment = await caseAppointment(prisma, actor, filters);
  return {
    deletedAt: null,
    type: 'NEW',
    status: 'IN_PROGRESS',
    appointment: {
      ...appointment,
      deletedAt: null,
      person: { AND: [viewableWhere(actor), { deactivatedAt: null }] },
    },
  };
}

/** Thành phần hồ sơ (Điều 34) của mọi quy trình đang xử lý, bổ nhiệm mới và bổ nhiệm lại. */
export async function dossierCases(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  today: string,
) {
  const [catalog, cases] = await Promise.all([
    dossierItems(prisma),
    prisma.case.findMany({
      where: { ...(await newInProgressWhere(prisma, actor, filters)), type: undefined },
      include: {
        steps: true,
        checklist: true,
        appointment: { include: { person: true, position: true, unit: true } },
      },
      orderBy: { id: 'asc' },
    }),
  ]);
  return cases.map((row) => ({ row, items: dossierOf(catalog, row, today) }));
}

export const DOSSIER_LIST_STATES = {
  dossierMissing: ['MISSING', 'NO_DATE'],
  dossierExpired: ['EXPIRED'],
  dossierExpiring: ['EXPIRING'],
} as const satisfies Record<string, readonly DossierState[]>;

export const hasState = (items: DossierItemDto[], states: readonly DossierState[]) =>
  items.some((i) => states.includes(i.state));

async function dossierSummary(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  today: string,
): Promise<DossierSummary | null> {
  if (!actor.permissions?.has('reappointment:view')) return null;
  const cases = await dossierCases(prisma, actor, filters, today);
  const count = (list: keyof typeof DOSSIER_LIST_STATES) =>
    cases.filter((c) => hasState(c.items, DOSSIER_LIST_STATES[list])).length;
  return {
    cases: cases.length,
    missing: count('dossierMissing'),
    expired: count('dossierExpired'),
    expiring: count('dossierExpiring'),
  };
}

export async function overview(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  today = todayIso(),
): Promise<DashboardOverview> {
  const settings = await loadDeadlineSettings(prisma);
  const rows = await activeAppointments(prisma, actor, filters);
  const alerts = rows.map((a) => toAlertRow(a, today, settings, actor));
  const year = Number(today.slice(0, 4));
  const [reappointed, newThisYear, newCases, dossier] = await Promise.all([
    prisma.case.count({ where: await completedWhere(prisma, actor, filters, 'REAPPOINT', year) }),
    prisma.case.count({ where: await completedWhere(prisma, actor, filters, 'NEW', year) }),
    prisma.case.findMany({
      where: await newInProgressWhere(prisma, actor, filters),
      select: { currentStep: true },
    }),
    dossierSummary(prisma, actor, filters, today),
  ]);

  const people = [...new Map(rows.map((a) => [a.personId, a.person])).values()];
  const months = Array.from({ length: 12 }, (_, i) =>
    addMonths(`${today.slice(0, 7)}-01`, i).slice(0, 7),
  );
  const byMonth = months.map((month) => ({
    label: `${month.slice(5)}/${month.slice(0, 4)}`,
    count: alerts.filter((r) => r.endDate.startsWith(month)).length,
  }));
  const byQuarter = ['1', '2', '3', '4'].map((q) => ({
    label: `Quý ${q}/${year}`,
    count: alerts.filter(
      (r) =>
        r.endDate.startsWith(String(year)) &&
        Math.ceil(Number(r.endDate.slice(5, 7)) / 3) === Number(q),
    ).length,
  }));
  const inProgress = alerts.filter((r) => r.caseStatus === 'IN_PROGRESS');

  const trend = await trendPoints(prisma, actor, filters, today);
  return {
    trend,
    cards: {
      total: people.length,
      expiring: alerts.filter((r) => r.level && r.level !== 'OVERDUE').length,
      overdue: alerts.filter((r) => r.level === 'OVERDUE').length,
      inProgress: inProgress.length,
      reappointedThisYear: reappointed,
      retirementClose: alerts.filter((r) => r.flags.includes('RETIREMENT_CLOSE')).length,
      newInProgress: newCases.length,
      newThisYear,
    },
    dossier,
    byUnit: tally(rows.map((a) => a.unit.name)),
    byPosition: tally(rows.map((a) => a.position.name)),
    byGender: tally(people.map(genderLabel)),
    byAge: tally(
      people.map((p) => ageLabel(p, today)),
      [...AGE_GROUPS.map((g) => g.label), 'Chưa ghi'],
    ),
    byQualification: tally(people.map(qualificationLabel)),
    bySteps: Array.from({ length: 8 }, (_, i) => ({
      label: `Bước ${i + 1}`,
      count: inProgress.filter((r) => r.currentStep === i + 1).length,
    })),
    byNewSteps: stepsOf('NEW').map((s) => ({
      label: newStepLabel(s.no),
      count: newCases.filter((c) => c.currentStep === s.no).length,
    })),
    byMonth,
    byQuarter,
  };
}

// ---------------------------------------------------------------------------
// Timeline cá nhân
// ---------------------------------------------------------------------------

export async function personTimeline(prisma: PrismaClient, actor: Actor, personId: number) {
  const person = await findViewable(prisma, actor, personId);
  const rows = await prisma.appointment.findMany({
    where: { personId, deletedAt: null, status: { not: 'PROPOSED' } },
    include: {
      position: true,
      unit: true,
      cases: { where: { deletedAt: null, status: { in: [...OPEN] } } },
    },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
  });
  const files = await prisma.storedFile.findMany({
    where: { ownerType: 'APPOINTMENT', ownerId: { in: rows.map((r) => r.id) }, deletedAt: null },
    select: { id: true, ownerId: true, originalName: true },
  });
  const terms = rows.map((a) => ({
    positionId: a.positionId,
    unitId: a.unitId,
    status: a.status,
    startDate: toIso(a.startDate),
    endDate: toIso(a.endDate),
  }));
  const ends = terms.map((t) => actualEndDate(t, terms));
  const items: TimelineItem[] = rows.map((a, i) => ({
    appointmentId: a.id,
    positionName: a.position.name,
    unitName: a.unit.name,
    startDate: toIso(a.startDate),
    endDate: ends[i]!,
    termEndDate: ends[i] === toIso(a.endDate) ? null : toIso(a.endDate),
    status: a.status as HeldStatus,
    statusLabel: appointmentStatusLabel({
      ...a,
      status: a.status as HeldStatus,
      processing: a.cases[0]?.status === 'IN_PROGRESS',
    }),
    concurrent: a.concurrent,
    decisionNo: a.decisionNo,
    decisionSymbol: a.decisionSymbol,
    decisionDate: toIso(a.decisionDate),
    termLabel: a.termLabel,
    caseStatus: a.cases[0]?.status ?? null,
    currentStep: a.cases[0]?.currentStep ?? null,
    files: files
      .filter((f) => f.ownerId === a.id)
      .map((f) => ({ id: f.id, originalName: f.originalName })),
  }));
  // Quy hoạch là dữ liệu nhạy cảm: chỉ hiện với người có quyền xem quy hoạch.
  const plannings = actor.permissions.has('planning:view')
    ? await listPlannings(prisma, personId)
    : [];
  return { personName: person.fullName, items, gaps: timelineGaps(items), plannings };
}

export function parseFilters(query: Record<string, unknown>): DashboardFilters {
  const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));
  const filters = {
    unitId: num(query.unitId),
    positionId: num(query.positionId),
    year: num(query.year),
  };
  for (const v of Object.values(filters)) {
    if (v !== undefined && !(Number.isInteger(v) && v > 0 && v <= MAX_ID)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Bộ lọc không hợp lệ.');
    }
  }
  if (filters.year && (filters.year < 1900 || filters.year > 2200)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Năm không hợp lệ.');
  }
  return filters;
}
