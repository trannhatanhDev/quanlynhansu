import {
  DECISION_STEP,
  REAPPOINT_STEPS,
  alertLevel,
  alertLevelRange,
  stepOffset,
  stepsOf,
  vietnamDate,
  type NewCaseQuery,
  type NewCaseRow,
  type NewCaseTarget,
  type Eligibility,
  type CaseDto,
  type CompleteCaseInput,
  type DossierEntryInput,
  type NewTermInput,
  type ReappointmentDetail,
  type ReappointmentQuery,
  type ReappointmentRow,
  type StepPartCode,
  type StepPartDto,
  type StepPartInput,
  type StepResult,
  type SuspensionInput,
} from '@qlns/shared';
import type { Appointment, Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { inScope, type Actor } from '../../lib/context.js';
import { todayIso, toDate, toDateOrNull, toIso, toIsoOrNull } from '../../lib/date.js';
import { defaultTermYears } from '../../lib/settings.js';
import { checkEligibility, daysBetween, openBlocks } from '../../rules/eligibility.js';
import {
  afterActivity,
  assertCanComplete,
  assertEditable,
  completionWarnings,
  currentStep,
  planReopen,
  type MeetingCounts,
  type StepState,
} from '../../workflow/reappointment.js';
import { expandUnits } from '../auth/access.js';
import { loadDeadlineSettings } from '../dashboard/dashboard.service.js';
import { meetingCounts } from '../meetings/meetings.data.js';
import { caseDossier, saveDossierEntry } from './dossier.js';
import { eligibilityInput } from './eligibility-input.js';
import {
  addAppointment,
  findEditable,
  findViewable,
  lockPerson,
  notifyDueDate,
  syncHistory,
  viewableWhere,
} from '../persons/persons.service.js';

type Db = Prisma.TransactionClient;

const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
const OPEN_STATUSES = ['IN_PROGRESS', 'SUSPENDED'] as const;

const log = (
  db: Db,
  actor: Actor,
  action: string,
  caseId: number,
  detail?: Prisma.InputJsonValue,
) =>
  audit(db, {
    userId: actor.userId,
    action,
    resource: 'case',
    resourceId: caseId,
    detail,
    ip: actor.ip,
  });

async function setting<T>(db: Db, key: string): Promise<T> {
  const row = await db.setting.findUnique({ where: { key } });
  if (!row) throw new AppError(500, 'MISSING_SETTING', `Thiếu cấu hình ${key}.`);
  return row.value as T;
}

// ---------------------------------------------------------------------------
// Danh sách "Quản lý các cá nhân"
// ---------------------------------------------------------------------------

export async function listAppointments(
  prisma: PrismaClient,
  actor: Actor,
  query: ReappointmentQuery,
) {
  const personFilters: Prisma.PersonWhereInput[] = [viewableWhere(actor), { deactivatedAt: null }];
  if (query.q) {
    personFilters.push({ OR: [{ fullName: { contains: query.q } }, { nationalId: query.q }] });
  }
  const where: Prisma.AppointmentWhereInput = {
    deletedAt: null,
    status: 'ACTIVE',
    person: { AND: personFilters },
    ...(query.positionId && { positionId: query.positionId }),
    ...(query.year && {
      endDate: { gte: toDate(`${query.year}-01-01`), lte: toDate(`${query.year}-12-31`) },
    }),
  };
  const today = todayIso();
  const { levels } = await loadDeadlineSettings(prisma);
  if (query.level) {
    const { from, to } = alertLevelRange(query.level, levels, today);
    where.AND = [{ endDate: { ...(from && { gte: toDate(from) }), lte: toDate(to) } }];
  }
  if (query.unitId) {
    const units = await prisma.unit.findMany({
      where: { deletedAt: null },
      select: { id: true, parentId: true },
    });
    where.unitId = { in: [...expandUnits([query.unitId], units)] };
  }

  const [total, rows] = await Promise.all([
    prisma.appointment.count({ where }),
    prisma.appointment.findMany({
      where,
      include: {
        person: true,
        position: true,
        unit: true,
        suspensions: { where: { deletedAt: null } },
        cases: {
          where: { deletedAt: null, status: { in: [...OPEN_STATUSES] } },
          include: { steps: true },
        },
      },
      // Quá hạn lên trên cùng, rồi đến người sắp hết hạn nhất.
      orderBy: [{ endDate: 'asc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  const missing = await missingEvidence(
    prisma,
    rows.map((a) => a.id),
  );
  const minMonthsByTerm = await setting<Record<string, number>>(
    prisma,
    'retirement.min_months_by_term',
  );
  const stepOfCase = (c: (typeof rows)[number]['cases'][number] | undefined) =>
    c?.steps.find((s) => s.stepNo === c.currentStep);
  const items: ReappointmentRow[] = rows.map((a) => ({
    appointmentId: a.id,
    personId: a.personId,
    fullName: a.person.fullName,
    positionName: a.position.name,
    unitName: a.unit.name,
    endDate: toIso(a.endDate),
    daysLeft: daysBetween(today, toIso(a.endDate)),
    level: alertLevel(daysBetween(today, toIso(a.endDate)), levels),
    caseStatus: a.cases[0]?.status ?? null,
    currentStep: a.cases[0]?.currentStep ?? null,
    currentStepStatus: stepOfCase(a.cases[0])?.status ?? null,
    currentStepNeedsReview: stepOfCase(a.cases[0])?.needsReview ?? false,
    inEditScope: inScope(actor, a.person.unitId),
    previousIncomplete: missing.has(a.id),
    openBlocks: openBlocks(eligibilityInput(a, today, minMonthsByTerm)),
  }));
  return { total, items };
}

/** Lần bổ nhiệm mới mà quy trình tạo ra nó còn bước chưa tick hoặc chưa có minh chứng. */
async function missingEvidence(db: Db, appointmentIds: number[]): Promise<Set<number | null>> {
  const cases = await db.case.findMany({
    where: { deletedAt: null, status: 'COMPLETED', resultAppointmentId: { in: appointmentIds } },
    include: { steps: true },
  });
  const files = await db.storedFile.findMany({
    where: {
      ownerType: 'CASE_STEP',
      ownerId: { in: cases.flatMap((c) => c.steps.map((s) => s.id)) },
      deletedAt: null,
    },
    select: { ownerId: true },
  });
  const withFile = new Set(files.map((f) => f.ownerId));
  return new Set(
    cases
      .filter((c) => c.steps.some((s) => s.status !== 'COMPLETED' || !withFile.has(s.id)))
      .map((c) => c.resultAppointmentId),
  );
}

// ---------------------------------------------------------------------------
// Chi tiết
// ---------------------------------------------------------------------------

const caseInclude = {
  appointment: { include: { person: { select: { retirementDate: true } } } },
  checklist: true,
  steps: {
    orderBy: { stepNo: 'asc' },
    include: {
      doneBy: { select: { fullName: true } },
      parts: { include: { doneBy: { select: { fullName: true } } } },
      externalDocs: {
        where: { deletedAt: null, kind: 'INPUT' },
        take: 1,
        include: { file: { include: { uploadedBy: { select: { fullName: true } } } } },
      },
    },
  },
} satisfies Prisma.CaseInclude;
type CaseRow = Prisma.CaseGetPayload<{ include: typeof caseInclude }>;

async function stepFiles(db: Db, stepIds: number[]) {
  return db.storedFile.findMany({
    where: { ownerType: 'CASE_STEP', ownerId: { in: stepIds }, deletedAt: null },
    include: { uploadedBy: { select: { fullName: true } } },
    orderBy: { id: 'asc' },
  });
}

function toState(
  step: CaseRow['steps'][number],
  evidenceCount: number,
  meetings?: MeetingCounts,
  offset = 0,
  dates?: StepState['dates'],
): StepState {
  const input = step.externalDocs[0];
  return {
    stepNo: step.stepNo,
    offset,
    status: step.status,
    needsReview: step.needsReview,
    evidenceCount,
    skipped: step.parts.filter((p) => p.state === 'SKIPPED').map((p) => p.part as StepPartCode),
    ...(meetings && { meetings }),
    ...(dates && step.stepNo === DECISION_STEP && { dates }),
    input: {
      number: input?.number ?? null,
      symbol: input?.symbol ?? null,
      date: toIsoOrNull(input?.date ?? null),
      result: (input?.result as StepResult | null) ?? null,
    },
    output: {
      number: step.outputNumber,
      symbol: step.outputSymbol,
      date: toIsoOrNull(step.outputDate),
    },
  };
}

/** Các mốc để kiểm tra ngày quyết định và nhiệm kỳ mới ở bước 8. */
const decisionDates = (row: CaseRow): StepState['dates'] => ({
  today: todayIso(),
  openedOn: vietnamDate(row.createdAt),
  previousEnd: row.type === 'REAPPOINT' ? toIso(row.appointment.endDate) : null,
  newEnd: toIsoOrNull(row.newEndDate),
  retirement: toIsoOrNull(row.appointment.person.retirementDate),
});

function inputFileOf(
  file: (CaseRow['steps'][number]['externalDocs'][number]['file'] & object) | null | undefined,
) {
  if (!file || file.deletedAt) return null;
  return {
    id: file.id,
    originalName: file.originalName,
    size: file.size,
    uploadedBy: file.uploadedBy?.fullName ?? null,
    createdAt: file.createdAt.toISOString(),
  };
}

async function toCaseDto(db: Db, row: CaseRow): Promise<CaseDto> {
  const files = await stepFiles(
    db,
    row.steps.map((s) => s.id),
  );
  const counts = await meetingCounts(db, row.id);
  const states = row.steps.map((s) =>
    toState(
      s,
      files.filter((f) => f.ownerId === s.id).length,
      s.stepNo === 5 ? counts : undefined,
      stepOffset(row.type),
      decisionDates(row),
    ),
  );
  return {
    id: row.id,
    type: row.type,
    appointmentId: row.appointmentId,
    status: row.status,
    currentStep: row.currentStep,
    notifyDue: toIsoOrNull(row.notifyDue),
    openNote: row.openNote,
    stopReason: row.stopReason,
    createdAt: row.createdAt.toISOString(),
    dossier: await caseDossier(db, row),
    newTerm:
      row.newTermYears && row.newEndDate
        ? {
            termYears: row.newTermYears,
            endDate: toIso(row.newEndDate),
            termLabel: row.newTermLabel,
          }
        : null,
    resultAppointmentId: row.resultAppointmentId,
    steps: row.steps.map((s, i) => {
      const state = states[i]!;
      return {
        stepNo: s.stepNo,
        status: s.status,
        needsReview: s.needsReview,
        note: s.note,
        doneBy: s.doneBy?.fullName ?? null,
        doneAt: s.doneAt?.toISOString() ?? null,
        input: state.input,
        output: state.output,
        parts: Object.fromEntries(
          s.parts.map((p): [string, StepPartDto] => [
            p.part,
            {
              state: p.state as StepPartDto['state'],
              note: p.note,
              by: p.doneBy?.fullName ?? null,
              at: p.updatedAt.toISOString(),
            },
          ]),
        ),
        inputFile: inputFileOf(s.externalDocs[0]?.file),
        files: files
          .filter((f) => f.ownerId === s.id)
          .map((f) => ({
            id: f.id,
            originalName: f.originalName,
            size: f.size,
            uploadedBy: f.uploadedBy?.fullName ?? null,
            createdAt: f.createdAt.toISOString(),
          })),
        warnings: completionWarnings(state, states),
      };
    }),
  };
}

async function findAppointment(db: Db, actor: Actor, appointmentId: number, edit: boolean) {
  const appointment = await db.appointment.findFirst({
    where: { id: appointmentId, deletedAt: null },
    include: { position: true, unit: true },
  });
  if (!appointment) throw notFound();
  const person = await (edit ? findEditable : findViewable)(db, actor, appointment.personId);
  return { appointment, person };
}

async function eligibilityOf(db: Db, appointmentId: number) {
  const appointment = await db.appointment.findUniqueOrThrow({
    where: { id: appointmentId },
    include: { person: true, suspensions: { where: { deletedAt: null } } },
  });
  const result = checkEligibility(
    eligibilityInput(appointment, todayIso(), await setting(db, 'retirement.min_months_by_term')),
  );
  if (appointment.status === 'PROPOSED') {
    result.warnings = [];
    result.blockers = [
      'Hồ sơ bổ nhiệm mới đã đóng. Muốn làm lại hãy mở hồ sơ mới ở trang Bổ nhiệm mới.',
    ];
  } else if (appointment.status !== 'ACTIVE') {
    result.blockers.unshift('Lần bổ nhiệm này đã kết thúc.');
  }
  return result;
}

export async function getDetail(
  prisma: PrismaClient,
  actor: Actor,
  appointmentId: number,
): Promise<ReappointmentDetail> {
  const { appointment, person } = await findAppointment(prisma, actor, appointmentId, false);
  const cases = await prisma.case.findMany({
    where: {
      deletedAt: null,
      appointment: { personId: person.id, positionId: appointment.positionId },
    },
    include: caseInclude,
    orderBy: { id: 'desc' },
  });
  const isCurrent = (c: CaseRow) =>
    c.appointmentId === appointment.id && (OPEN_STATUSES as readonly string[]).includes(c.status);
  const current = cases.find(isCurrent);
  const isNew = appointment.status === 'PROPOSED';
  const holdings = isNew
    ? await prisma.appointment.findMany({
        where: { personId: person.id, status: 'ACTIVE', deletedAt: null },
        include: { position: true, unit: true },
        orderBy: { startDate: 'asc' },
      })
    : [];
  const ended = appointment.status === 'ENDED';
  const successor = ended
    ? await prisma.appointment.findFirst({
        where: {
          personId: person.id,
          positionId: appointment.positionId,
          unitId: appointment.unitId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true, endDate: true },
      })
    : null;
  const suspensions = await prisma.caseSuspension.findMany({
    where: { appointmentId, deletedAt: null },
    orderBy: { fromDate: 'desc' },
  });
  return {
    caseType: isNew ? 'NEW' : 'REAPPOINT',
    holdings: holdings.map((h) => ({
      appointmentId: h.id,
      positionName: h.position.name,
      unitName: h.unit.name,
      endDate: toIso(h.endDate),
    })),
    appointmentId,
    personId: person.id,
    fullName: person.fullName,
    positionName: appointment.position.name,
    unitName: appointment.unit.name,
    startDate: toIso(appointment.startDate),
    endDate: toIso(appointment.endDate),
    daysLeft: daysBetween(todayIso(), toIso(appointment.endDate)),
    retirementDate: toIsoOrNull(person.retirementDate),
    inEditScope: inScope(actor, person.unitId),
    ended,
    successor: successor && {
      appointmentId: successor.id,
      endDate: toIso(successor.endDate),
    },
    eligibility: await eligibilityOf(prisma, appointmentId),
    suspensions: suspensions.map((s) => ({
      id: s.id,
      reasonType: s.reasonType,
      reason: s.reason,
      fromDate: toIso(s.fromDate),
      toDate: toIsoOrNull(s.toDate),
    })),
    current: current ? await toCaseDto(prisma, current) : null,
    previous: await Promise.all(
      cases
        // Hồ sơ bổ nhiệm mới đang mở cho cùng chức vụ có trang riêng.
        .filter(
          (c) =>
            !isCurrent(c) &&
            !(c.type === 'NEW' && (OPEN_STATUSES as readonly string[]).includes(c.status)),
        )
        .map((c) => toCaseDto(prisma, c)),
    ),
  };
}

// ---------------------------------------------------------------------------
// Mở quy trình, tạm hoãn
// ---------------------------------------------------------------------------

export async function openCase(
  prisma: PrismaClient,
  actor: Actor,
  appointmentId: number,
  note: string,
): Promise<number> {
  const target = await prisma.appointment.findUnique({ where: { id: appointmentId } });
  if (!target) throw notFound();
  return prisma.$transaction(async (tx) => {
    // Khoá trước khi đọc để hai người bấm cùng lúc không tạo hai quy trình.
    await lockPerson(tx, target.personId);
    const { appointment } = await findAppointment(tx, actor, appointmentId, true);
    const existing = await tx.case.findFirst({
      where: { appointmentId, deletedAt: null, status: { in: [...OPEN_STATUSES] } },
    });
    if (existing) throw new AppError(409, 'CASE_EXISTS', 'Đã có quy trình đang mở.');

    const { blockers, warnings } = await eligibilityOf(tx, appointmentId);
    if (blockers.length) throw new AppError(409, 'NOT_ELIGIBLE', blockers.join(' '));
    if (warnings.length && !note) {
      throw new AppError(409, 'NEEDS_CONFIRMATION', `${warnings.join(' ')} Cần ghi lý do.`);
    }
    const created = await tx.case.create({
      data: {
        appointmentId,
        notifyDue: await notifyDueDate(tx, toIso(appointment.endDate)),
        openNote: warnings.length ? note : null,
        steps: { create: REAPPOINT_STEPS.map((s) => ({ stepNo: s.no })) },
      },
    });
    await log(tx, actor, 'open', created.id, { appointmentId, warnings, note });
    return created.id;
  });
}

export async function addSuspension(
  prisma: PrismaClient,
  actor: Actor,
  appointmentId: number,
  input: SuspensionInput,
): Promise<void> {
  const { appointment } = await findAppointment(prisma, actor, appointmentId, true);
  if (appointment.status === 'ENDED') {
    throw new AppError(409, 'APPOINTMENT_ENDED', 'Lần bổ nhiệm này đã kết thúc.');
  }
  const row = await prisma.caseSuspension.create({
    data: {
      appointmentId,
      reasonType: input.reasonType,
      reason: input.reason,
      fromDate: toDate(input.fromDate),
      toDate: toDateOrNull(input.toDate),
    },
  });
  await audit(prisma, {
    userId: actor.userId,
    action: 'create',
    resource: 'suspension',
    resourceId: row.id,
    detail: { appointmentId, reasonType: input.reasonType },
    ip: actor.ip,
  });
}

export async function updateSuspension(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  input: SuspensionInput,
): Promise<void> {
  const row = await prisma.caseSuspension.findFirst({ where: { id, deletedAt: null } });
  if (!row) throw notFound();
  await findAppointment(prisma, actor, row.appointmentId, true);
  await prisma.caseSuspension.update({
    where: { id },
    data: {
      reasonType: input.reasonType,
      reason: input.reason,
      fromDate: toDate(input.fromDate),
      toDate: toDateOrNull(input.toDate),
    },
  });
  await audit(prisma, {
    userId: actor.userId,
    action: 'update',
    resource: 'suspension',
    resourceId: id,
    ip: actor.ip,
  });
}

// ---------------------------------------------------------------------------
// Thao tác trên các bước
// ---------------------------------------------------------------------------

/**
 * Giao dịch có thể đổi các lần bổ nhiệm (ra quyết định, mở lại quyết định): khoá hồ sơ trước,
 * loadCase khoá quy trình sau, cùng thứ tự với các thao tác ở trang hồ sơ.
 */
async function withLockedPerson(
  prisma: PrismaClient,
  caseId: number,
  run: (tx: Db) => Promise<void>,
) {
  const row = await prisma.case.findUnique({
    where: { id: caseId },
    select: { appointment: { select: { personId: true } } },
  });
  if (!row) throw notFound();
  await prisma.$transaction(async (tx) => {
    await lockPerson(tx, row.appointment.personId);
    await run(tx);
  });
}

/**
 * Nạp quy trình, kiểm tra phạm vi và khoá dòng để thao tác tuần tự. Hồ sơ đã ngừng sử dụng
 * thì không thao tác được, trừ việc dừng quy trình (`allowDeactivated`).
 */
export async function loadCase(
  db: Db,
  actor: Actor,
  caseId: number,
  { allowDeactivated = false } = {},
) {
  await db.$queryRaw`SELECT id FROM cases WHERE id = ${caseId} FOR UPDATE`;
  const row = await db.case.findFirst({
    where: { id: caseId, deletedAt: null },
    include: caseInclude,
  });
  if (!row) throw notFound();
  const person = await findViewable(db, actor, row.appointment.personId);
  if (!inScope(actor, person.unitId)) {
    throw new AppError(403, 'OUT_OF_SCOPE', 'Hồ sơ ngoài phạm vi đơn vị bạn phụ trách xử lý.');
  }
  if (person.deactivatedAt && !allowDeactivated) {
    throw new AppError(409, 'DEACTIVATED', 'Hồ sơ cá nhân đã ngừng sử dụng.');
  }
  const files = await stepFiles(
    db,
    row.steps.map((s) => s.id),
  );
  const counts = await meetingCounts(db, row.id);
  const states = row.steps.map((s) =>
    toState(
      s,
      files.filter((f) => f.ownerId === s.id).length,
      s.stepNo === 5 ? counts : undefined,
      stepOffset(row.type),
      decisionDates(row),
    ),
  );
  const stepId = (stepNo: number) => {
    const step = row.steps.find((s) => s.stepNo === stepNo);
    if (!step) throw new AppError(404, 'NOT_FOUND', 'Không có bước này.');
    return step.id;
  };
  return { row, person, states, stepId };
}

/** Đánh dấu bước đã có hoạt động (nhập liệu, tạo văn bản, upload). */
export async function touchStep(db: Db, stepId: number, state: StepState) {
  await db.caseStep.update({
    where: { id: stepId },
    data: { status: afterActivity(state.status) },
  });
}

export async function saveStepInput(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  input: {
    number: string | null;
    symbol: string | null;
    date: string | null;
    result: StepResult | null;
  },
) {
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    const state = assertEditable(row.status, states, stepNo);
    const data = {
      number: input.number,
      symbol: input.symbol,
      date: toDateOrNull(input.date),
      result: input.result,
    };
    const caseStepId = stepId(stepNo);
    const existing = await tx.externalDoc.findFirst({
      where: { caseStepId, kind: 'INPUT', deletedAt: null },
    });
    if (existing) await tx.externalDoc.update({ where: { id: existing.id }, data });
    else await tx.externalDoc.create({ data: { ...data, caseStepId, kind: 'INPUT' } });
    await touchStep(tx, caseStepId, state);
    await log(tx, actor, 'step_input', caseId, { stepNo, ...input });
  });
}

/** Xoá văn bản đầu vào đã lưu, kể cả bản đã ký đính kèm. */
export async function deleteStepInput(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
) {
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    assertEditable(row.status, states, stepNo);
    const doc = await tx.externalDoc.findFirst({
      where: { caseStepId: stepId(stepNo), kind: 'INPUT', deletedAt: null },
    });
    if (!doc) throw new AppError(404, 'NOT_FOUND', 'Chưa có văn bản đầu vào.');
    const now = new Date();
    if (doc.fileId) {
      await tx.storedFile.update({ where: { id: doc.fileId }, data: { deletedAt: now } });
    }
    await tx.externalDoc.update({ where: { id: doc.id }, data: { deletedAt: now, fileId: null } });
    await log(tx, actor, 'step_input_delete', caseId, { stepNo });
  });
}

/**
 * Tick Hoàn thành / Bỏ qua một mục con của bước, hoặc bỏ tick (state null).
 * Mọi lần đổi đều ghi nhật ký kèm trạng thái trước và sau, lý do, người thực hiện.
 */
export async function setStepPart(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  part: StepPartCode,
  input: StepPartInput,
) {
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    const state = assertEditable(row.status, states, stepNo);
    const caseStepId = stepId(stepNo);
    const existing = await tx.caseStepPart.findUnique({
      where: { caseStepId_part: { caseStepId, part } },
    });
    if (input.state === null) {
      if (existing) await tx.caseStepPart.delete({ where: { id: existing.id } });
    } else {
      const data = { state: input.state, note: input.note || null, doneById: actor.userId };
      await tx.caseStepPart.upsert({
        where: { caseStepId_part: { caseStepId, part } },
        create: { caseStepId, part, ...data },
        update: data,
      });
      await touchStep(tx, caseStepId, state);
    }
    await log(tx, actor, 'step_part', caseId, {
      stepNo,
      part,
      from: existing?.state ?? null,
      to: input.state,
      note: input.note,
    });
  });
}

export async function issueStep(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  output: { number: string; symbol: string | null; date: string },
) {
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    assertEditable(row.status, states, stepNo);
    await tx.caseStep.update({
      where: { id: stepId(stepNo) },
      data: {
        status: 'ISSUED',
        outputNumber: output.number,
        outputSymbol: output.symbol,
        outputDate: toDate(output.date),
      },
    });
    await log(tx, actor, 'step_issue', caseId, { stepNo, ...output });
  });
}

async function refreshCurrentStep(db: Db, caseId: number) {
  const row = await db.case.findUniqueOrThrow({ where: { id: caseId }, include: caseInclude });
  await db.case.update({
    where: { id: caseId },
    data: { currentStep: currentStep(row.steps.map((s) => toState(s, 0))) },
  });
}

/** Nhập nhiệm kỳ mới ở bước 8; từ ngày lấy theo ngày quyết định nên không nhập ở đây. */
export async function saveNewTerm(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  input: NewTermInput,
) {
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    const state = assertEditable(row.status, states, DECISION_STEP);
    if (state.output.date && input.endDate <= state.output.date) {
      throw new AppError(400, 'INVALID_TERM', 'Ngày hết nhiệm kỳ phải sau ngày quyết định.');
    }
    await tx.case.update({
      where: { id: caseId },
      data: {
        newTermYears: input.termYears,
        newEndDate: toDate(input.endDate),
        newTermLabel: input.termLabel,
      },
    });
    await touchStep(tx, stepId(DECISION_STEP), state);
    await log(tx, actor, 'new_term', caseId, { ...input });
  });
}

/** Ghi nhận thành phần hồ sơ Điều 34; bổ sung được cả khi quy trình đã hoàn thành. */
export async function saveDossier(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  itemId: number,
  input: DossierEntryInput,
) {
  await prisma.$transaction(async (tx) => {
    const { row } = await loadCase(tx, actor, caseId);
    if (row.status !== 'IN_PROGRESS' && row.status !== 'COMPLETED') {
      throw new AppError(409, 'CASE_NOT_OPEN', 'Hồ sơ đang tạm dừng hoặc đã đóng.');
    }
    await saveDossierEntry(tx, caseId, itemId, input);
    await log(tx, actor, 'dossier', caseId, { itemId, ...input });
  });
}

type Confirmation = {
  confirm: boolean;
  note: string;
  appointConfirm?: boolean;
  endIds?: number[];
};

export async function completeStep(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  confirmation: Confirmation,
) {
  await withLockedPerson(prisma, caseId, (tx) =>
    finishStep(tx, actor, caseId, stepNo, confirmation),
  );
}

async function finishStep(
  tx: Db,
  actor: Actor,
  caseId: number,
  stepNo: number,
  confirmation: Confirmation,
) {
  const { row, states, stepId } = await loadCase(tx, actor, caseId);
  assertCanComplete(row.status, states, stepNo, confirmation);
  let createdAppointmentId: number | null = null;
  if (stepNo === DECISION_STEP) {
    createdAppointmentId = await appointFromDecision(
      tx,
      actor,
      row,
      states.find((s) => s.stepNo === stepNo)!,
      confirmation.appointConfirm === true,
      confirmation.endIds ?? [],
    );
  }
  const warnings = completionWarnings(
    states.find((s) => s.stepNo === stepNo)!,
    states,
  );
  await tx.caseStep.update({
    where: { id: stepId(stepNo) },
    data: {
      status: 'COMPLETED',
      doneById: actor.userId,
      doneAt: new Date(),
      needsReview: false,
      note: warnings.length ? confirmation.note : null,
    },
  });
  await refreshCurrentStep(tx, caseId);
  if (createdAppointmentId !== null) {
    await tx.case.update({
      where: { id: caseId },
      data: { status: 'COMPLETED', resultAppointmentId: createdAppointmentId },
    });
  }
  await log(tx, actor, 'step_complete', caseId, {
    stepNo,
    warnings,
    note: confirmation.note,
    ...(createdAppointmentId !== null && { appointmentId: createdAppointmentId }),
  });
}

/** "Hoàn thành hồ sơ": ghi quyết định, nhiệm kỳ mới rồi hoàn thành bước 8 trong cùng giao dịch. */
export async function completeCase(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  input: CompleteCaseInput,
) {
  await withLockedPerson(prisma, caseId, async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    assertEditable(row.status, states, DECISION_STEP);
    await tx.caseStep.update({
      where: { id: stepId(DECISION_STEP) },
      data: {
        outputNumber: input.number,
        outputSymbol: input.symbol,
        outputDate: toDate(input.date),
      },
    });
    await tx.case.update({
      where: { id: caseId },
      data: {
        newTermYears: input.termYears,
        newEndDate: toDate(input.endDate),
        newTermLabel: input.termLabel,
      },
    });
    await finishStep(tx, actor, caseId, DECISION_STEP, {
      confirm: input.note !== '',
      note: input.note,
      appointConfirm: input.appointConfirm,
      endIds: input.endIds,
    });
  });
}

/** Tạo lần bổ nhiệm mới từ quyết định ở bước 8; lần cũ chuyển "đã kết thúc", lịch sử được cập nhật. */
async function appointFromDecision(
  tx: Db,
  actor: Actor,
  row: Awaited<ReturnType<typeof loadCase>>['row'],
  state: StepState,
  confirmed: boolean,
  endIds: number[],
): Promise<number> {
  const { output } = state;
  if (!output.number || !output.date) {
    throw new AppError(409, 'DECISION_MISSING', 'Phải ghi số và ngày quyết định đã ban hành.');
  }
  if (!row.newTermYears || !row.newEndDate) {
    throw new AppError(
      409,
      'NEW_TERM_MISSING',
      'Phải nhập nhiệm kỳ mới (số năm, ngày hết nhiệm kỳ).',
    );
  }
  if (!confirmed) {
    throw new AppError(
      409,
      'NEEDS_APPOINT_CONFIRM',
      'Cần xác nhận tạo lần bổ nhiệm mới trước khi hoàn thành bước.',
    );
  }
  const old = row.appointment;
  if (row.type === 'NEW') {
    if (toIso(row.newEndDate) <= output.date) {
      throw new AppError(409, 'INVALID_TERM', 'Ngày hết nhiệm kỳ mới phải sau ngày quyết định.');
    }
    await appointNew(
      tx,
      actor,
      row,
      { number: output.number, symbol: output.symbol, date: output.date },
      endIds,
    );
    return old.id;
  }
  if (old.status !== 'ACTIVE') {
    throw new AppError(
      409,
      'APPOINTMENT_ENDED',
      'Chức vụ này đã kết thúc nên không bổ nhiệm lại được. Đề nghị người có quyền kết thúc hồ sơ.',
    );
  }
  if (output.date <= toIso(old.startDate)) {
    throw new AppError(
      409,
      'INVALID_DECISION_DATE',
      'Ngày quyết định phải sau ngày bắt đầu nhiệm kỳ hiện tại.',
    );
  }
  if (toIso(row.newEndDate) <= output.date) {
    throw new AppError(409, 'INVALID_TERM', 'Ngày hết nhiệm kỳ mới phải sau ngày quyết định.');
  }
  await saveReplaced(tx, row.id, [old]);
  return addAppointment(
    tx,
    old.personId,
    {
      positionId: old.positionId,
      unitId: old.unitId,
      startDate: output.date,
      endDate: toIso(row.newEndDate),
      termYears: row.newTermYears,
      decisionNo: output.number,
      decisionSymbol: output.symbol,
      decisionDate: output.date,
      termLabel: row.newTermLabel,
      concurrent: old.concurrent,
      statusDetail: null,
      statusText: null,
    },
    row.id,
  );
}

interface Replaced {
  id: number;
  status: 'ACTIVE' | 'ENDED';
  endDate: string;
  concurrent: boolean;
  /** Bản ghi lưu trước khi có hai trường này thì không khôi phục trạng thái chọn tay. */
  statusDetail?: Appointment['statusDetail'];
  statusText?: string | null;
  /** Quyết định đã kết thúc chức vụ này (bổ nhiệm mới); bản ghi cũ không có. */
  ended?: boolean;
  /** Quy trình bổ nhiệm lại bị đóng theo khi chức vụ kết thúc. */
  closedCases?: ClosedCase[];
}

interface ClosedCase {
  id: number;
  status: 'IN_PROGRESS' | 'SUSPENDED';
  stopReason: string | null;
  stoppedAt: string | null;
}

/** Chức vụ kết thúc theo quyết định bổ nhiệm mới: đóng luôn quy trình bổ nhiệm lại còn mở. */
async function closeReappointCases(
  tx: Db,
  actor: Actor,
  appointmentId: number,
): Promise<ClosedCase[]> {
  const open = await tx.case.findMany({
    where: {
      appointmentId,
      type: 'REAPPOINT',
      deletedAt: null,
      status: { in: [...OPEN_STATUSES] },
    },
  });
  const reason = 'Chức vụ đã kết thúc theo quyết định bổ nhiệm mới.';
  for (const c of open) {
    await tx.case.update({
      where: { id: c.id },
      data: { status: 'TERMINATED', stopReason: reason, stoppedAt: new Date() },
    });
    await log(tx, actor, 'terminate', c.id, { reason });
  }
  return open.map((c) => ({
    id: c.id,
    status: c.status as ClosedCase['status'],
    stopReason: c.stopReason,
    stoppedAt: c.stoppedAt?.toISOString() ?? null,
  }));
}

/** Lưu tình trạng các lần bổ nhiệm sắp bị thay đổi để mở lại bước Quyết định khôi phục được. */
async function saveReplaced(
  tx: Db,
  caseId: number,
  appointments: Appointment[],
  extra: (id: number) => Pick<Replaced, 'ended' | 'closedCases'> = () => ({}),
) {
  const replaced: Replaced[] = appointments.map((a) => ({
    id: a.id,
    status: a.status as Replaced['status'],
    endDate: toIso(a.endDate),
    concurrent: a.concurrent,
    statusDetail: a.statusDetail,
    statusText: a.statusText,
    ...extra(a.id),
  }));
  await tx.case.update({
    where: { id: caseId },
    data: { replacedAppointments: replaced as unknown as Prisma.InputJsonValue },
  });
}

/**
 * Quyết định bổ nhiệm mới: lần dự kiến thành "đang giữ". Chức vụ được chọn thì kết thúc
 * từ ngày quyết định, chức vụ còn giữ lại chuyển thành kiêm nhiệm.
 */
async function appointNew(
  tx: Db,
  actor: Actor,
  row: Awaited<ReturnType<typeof loadCase>>['row'],
  decision: { number: string; symbol: string | null; date: string },
  endIds: number[],
) {
  const draft = row.appointment;
  const held = await tx.appointment.findMany({
    where: { personId: draft.personId, status: 'ACTIVE', deletedAt: null },
  });
  if (endIds.some((id) => !held.some((h) => h.id === id))) {
    throw new AppError(400, 'UNKNOWN_HOLDING', 'Chức vụ cần kết thúc không còn đang giữ.');
  }
  const duplicate = held.find(
    (h) => h.positionId === draft.positionId && h.unitId === draft.unitId && !endIds.includes(h.id),
  );
  if (duplicate) {
    throw new AppError(409, 'DUPLICATE', 'Người này đang giữ đúng chức vụ, đơn vị này.');
  }
  const closed = new Map<number, ClosedCase[]>();
  for (const id of endIds) closed.set(id, await closeReappointCases(tx, actor, id));
  await saveReplaced(tx, row.id, held, (id) => ({
    ended: endIds.includes(id),
    closedCases: closed.get(id) ?? [],
  }));
  for (const h of held) {
    const ending = endIds.includes(h.id);
    if (ending && decision.date <= toIso(h.startDate)) {
      throw new AppError(
        409,
        'INVALID_DECISION_DATE',
        'Ngày quyết định phải sau ngày bắt đầu của chức vụ cần kết thúc.',
      );
    }
    await tx.appointment.update({
      where: { id: h.id },
      data: ending
        ? {
            status: 'ENDED',
            statusDetail: null,
            statusText: null,
            ...(toIso(h.endDate) > decision.date && { endDate: toDate(decision.date) }),
          }
        : { concurrent: true },
    });
    await syncHistory(tx, h.id);
  }
  await tx.appointment.update({
    where: { id: draft.id },
    data: {
      status: 'ACTIVE',
      startDate: toDate(decision.date),
      endDate: row.newEndDate!,
      termYears: row.newTermYears!,
      decisionNo: decision.number,
      decisionSymbol: decision.symbol,
      decisionDate: toDate(decision.date),
      termLabel: row.newTermLabel,
    },
  });
  await syncHistory(tx, draft.id);
  // Lịch sử đã bị xoá mềm ở lần mở lại trước thì hiện lại.
  await tx.positionHistory.updateMany({
    where: { sourceAppointmentId: draft.id },
    data: { deletedAt: null },
  });
}

/**
 * Chỉ hoàn tác được khi lần bổ nhiệm vừa tạo vẫn là lần mới nhất và chưa phát sinh gì thêm;
 * nếu không sẽ có hai lần "đang giữ" hoặc quy trình nằm trên lần bổ nhiệm đã xoá.
 */
async function assertRevertible(tx: Db, resultId: number) {
  const result = await tx.appointment.findUniqueOrThrow({ where: { id: resultId } });
  const refuse = (message: string) => new AppError(409, 'DECISION_IN_USE', message);
  if (result.status !== 'ACTIVE') {
    throw refuse(
      'Lần bổ nhiệm tạo từ quyết định này đã kết thúc hoặc đã có quyết định sau. Hãy mở lại quyết định sau trước.',
    );
  }
  const open = await tx.case.findFirst({
    where: {
      appointmentId: resultId,
      type: 'REAPPOINT',
      deletedAt: null,
      status: { in: [...OPEN_STATUSES] },
    },
  });
  if (open) {
    throw refuse(
      'Lần bổ nhiệm tạo từ quyết định này đang có quy trình bổ nhiệm lại. Hãy kết thúc quy trình đó trước.',
    );
  }
}

/** Chức vụ sắp khôi phục "đang giữ" không được trùng với một lần khác đang giữ. */
async function assertRestorable(tx: Db, appointmentId: number, exceptId: number) {
  const a = await tx.appointment.findUniqueOrThrow({ where: { id: appointmentId } });
  const clash = await tx.appointment.findFirst({
    where: {
      id: { notIn: [appointmentId, exceptId] },
      personId: a.personId,
      positionId: a.positionId,
      unitId: a.unitId,
      status: 'ACTIVE',
      deletedAt: null,
    },
  });
  if (clash) {
    throw new AppError(
      409,
      'DECISION_IN_USE',
      'Đã có lần bổ nhiệm khác đang giữ đúng chức vụ, đơn vị cần khôi phục. Hãy xử lý lần đó trước.',
    );
  }
}

async function revertNew(tx: Db, row: Awaited<ReturnType<typeof loadCase>>['row']) {
  await assertRevertible(tx, row.appointmentId);
  await tx.appointment.update({
    where: { id: row.appointmentId },
    data: { status: 'PROPOSED', decisionNo: '', decisionSymbol: null },
  });
  await tx.positionHistory.updateMany({
    where: { sourceAppointmentId: row.appointmentId },
    data: { deletedAt: new Date() },
  });
  for (const h of (row.replacedAppointments ?? []) as unknown as Replaced[]) {
    const now = await tx.appointment.findUniqueOrThrow({ where: { id: h.id } });
    // Đã bị xoá sau quyết định thì không dựng lại.
    if (now.deletedAt) continue;
    if (h.ended === false) {
      // Quyết định chỉ chuyển chức vụ này thành kiêm nhiệm; giữ các thay đổi khác về sau.
      await tx.appointment.update({ where: { id: h.id }, data: { concurrent: h.concurrent } });
      await syncHistory(tx, h.id);
      continue;
    }
    if (h.status === 'ACTIVE') await assertRestorable(tx, h.id, row.appointmentId);
    for (const c of h.closedCases ?? []) {
      await tx.case.updateMany({
        where: { id: c.id, status: 'TERMINATED', deletedAt: null },
        data: {
          status: c.status,
          stopReason: c.stopReason,
          stoppedAt: c.stoppedAt ? new Date(c.stoppedAt) : null,
        },
      });
    }
    await tx.appointment.update({
      where: { id: h.id },
      data: {
        status: h.status,
        endDate: toDate(h.endDate),
        concurrent: h.concurrent,
        statusDetail: h.statusDetail,
        statusText: h.statusText,
      },
    });
    await syncHistory(tx, h.id);
  }
  await tx.case.update({
    where: { id: row.id },
    data: { status: 'IN_PROGRESS', resultAppointmentId: null },
  });
}

/** Admin mở lại bước 8 đã hoàn thành: hoàn tác lần bổ nhiệm vừa tạo, khôi phục lần cũ. */
async function revertDecision(tx: Db, row: Awaited<ReturnType<typeof loadCase>>['row']) {
  const resultId = row.resultAppointmentId;
  if (resultId) {
    await assertRevertible(tx, resultId);
    await assertRestorable(tx, row.appointmentId, resultId);
    const now = new Date();
    await tx.appointment.update({ where: { id: resultId }, data: { deletedAt: now } });
    await tx.positionHistory.updateMany({
      where: { sourceAppointmentId: resultId },
      data: { deletedAt: now },
    });
  }
  const replaced = (row.replacedAppointments ?? []) as unknown as Replaced[];
  const old = replaced.find((r) => r.id === row.appointmentId);
  await tx.appointment.update({
    where: { id: row.appointmentId },
    data: { status: 'ACTIVE', statusDetail: old?.statusDetail, statusText: old?.statusText },
  });
  await syncHistory(tx, row.appointmentId);
  await tx.case.update({
    where: { id: row.id },
    data: { status: 'IN_PROGRESS', resultAppointmentId: null },
  });
}

export async function reopenStep(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  reason: string,
) {
  await withLockedPerson(prisma, caseId, async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    let caseStatus = row.status;
    if (row.status === 'COMPLETED' && stepNo === DECISION_STEP) {
      // Mở lại bước 8 của quy trình đã đóng hoàn tác lần bổ nhiệm mới nên chỉ admin làm được.
      if (actor.roleCode !== 'ADMIN') {
        throw new AppError(403, 'ADMIN_ONLY', 'Chỉ quản trị viên mở lại được bước 8.');
      }
      if (row.type === 'NEW') await revertNew(tx, row);
      else await revertDecision(tx, row);
      caseStatus = 'IN_PROGRESS';
    }
    const plan = planReopen(caseStatus, states, stepNo);
    await tx.caseStep.update({
      where: { id: stepId(stepNo) },
      data: { status: plan.status, doneById: null, doneAt: null, note: `Mở lại: ${reason}` },
    });
    await tx.caseStep.updateMany({
      where: { caseId, stepNo: { in: plan.flag } },
      data: { needsReview: true },
    });
    await refreshCurrentStep(tx, caseId);
    await log(tx, actor, 'step_reopen', caseId, { stepNo, reason, flagged: plan.flag });
  });
}

/** Bước đã hoàn thành bị gắn cờ: người xử lý xác nhận đã rà soát, không phải sửa. */
export async function markReviewed(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
) {
  await prisma.$transaction(async (tx) => {
    const { row, stepId } = await loadCase(tx, actor, caseId);
    if (row.status !== 'IN_PROGRESS') {
      throw new AppError(409, 'CASE_NOT_OPEN', 'Hồ sơ đang tạm dừng hoặc đã đóng.');
    }
    await tx.caseStep.update({ where: { id: stepId(stepNo) }, data: { needsReview: false } });
    await log(tx, actor, 'step_reviewed', caseId, { stepNo });
  });
}

export async function stopCase(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  mode: 'SUSPEND' | 'TERMINATE',
  reason: string,
) {
  await prisma.$transaction(async (tx) => {
    const { row } = await loadCase(tx, actor, caseId, { allowDeactivated: true });
    const allowed =
      row.status === 'IN_PROGRESS' || (row.status === 'SUSPENDED' && mode === 'TERMINATE');
    if (!allowed) throw new AppError(409, 'CASE_NOT_OPEN', 'Hồ sơ không ở trạng thái dừng được.');
    await tx.case.update({
      where: { id: caseId },
      data: {
        status: mode === 'SUSPEND' ? 'SUSPENDED' : 'TERMINATED',
        stopReason: reason,
        stoppedAt: new Date(),
      },
    });
    await log(tx, actor, mode === 'SUSPEND' ? 'suspend' : 'terminate', caseId, { reason });
  });
}

export async function resumeCase(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  reason: string,
) {
  await prisma.$transaction(async (tx) => {
    const { row } = await loadCase(tx, actor, caseId);
    if (row.status !== 'SUSPENDED') {
      throw new AppError(409, 'NOT_SUSPENDED', 'Hồ sơ không ở trạng thái tạm dừng.');
    }
    await tx.case.update({
      where: { id: caseId },
      data: { status: 'IN_PROGRESS', stopReason: null, stoppedAt: null },
    });
    await log(tx, actor, 'resume', caseId, { reason, previousReason: row.stopReason });
  });
}

// ---------------------------------------------------------------------------
// Bổ nhiệm mới
// ---------------------------------------------------------------------------

/** Kiểm tra trước khi mở hồ sơ bổ nhiệm mới. */
export async function newCaseEligibility(
  db: Db,
  actor: Actor,
  target: NewCaseTarget,
): Promise<Eligibility> {
  const person = await findEditable(db, actor, target.personId);
  const blockers: string[] = [];
  const warnings: string[] = [];
  const [position, unit] = await Promise.all([
    db.position.findFirst({ where: { id: target.positionId, deletedAt: null, active: true } }),
    db.unit.findFirst({ where: { id: target.unitId, deletedAt: null } }),
  ]);
  if (!position) blockers.push('Chức vụ không có trong danh mục đang sử dụng.');
  if (!unit) blockers.push('Đơn vị không tồn tại.');
  if (person.deactivatedAt) blockers.push('Hồ sơ đã ngừng sử dụng.');
  const same = { personId: person.id, positionId: target.positionId, unitId: target.unitId };
  if (await db.appointment.findFirst({ where: { ...same, status: 'ACTIVE', deletedAt: null } })) {
    blockers.push('Người này đang giữ đúng chức vụ, đơn vị này.');
  }
  const open = await db.case.findFirst({
    where: {
      type: 'NEW',
      deletedAt: null,
      status: { in: [...OPEN_STATUSES] },
      appointment: same,
    },
  });
  if (open) blockers.push('Đã có hồ sơ bổ nhiệm mới đang mở cho chức vụ này.');

  const months = await db.setting.findUnique({ where: { key: 'appointment.new_min_months' } });
  const minMonths = Number(months?.value ?? 60);
  if (!person.retirementDate) {
    warnings.push('Hồ sơ chưa có ngày nghỉ hưu nên chưa kiểm tra được điều kiện tuổi.');
  } else {
    const limit = new Date(toDate(todayIso()));
    limit.setUTCMonth(limit.getUTCMonth() + minMonths);
    if (person.retirementDate < limit) {
      warnings.push(`Còn dưới ${minMonths} tháng đến tuổi nghỉ hưu.`);
    }
  }
  const planned = await db.planning.findFirst({
    where: {
      ...same,
      deletedAt: null,
      status: { in: ['PLANNED', 'ADDED'] },
      term: { toYear: { gte: Number(todayIso().slice(0, 4)) } },
    },
  });
  if (!planned) warnings.push('Người này chưa có trong quy hoạch chức vụ, đơn vị này.');
  return { blockers, warnings };
}

export async function openNewCase(
  prisma: PrismaClient,
  actor: Actor,
  input: NewCaseTarget & { note: string },
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    // Khoá dòng hồ sơ để hai người bấm cùng lúc không tạo hai quy trình.
    await lockPerson(tx, input.personId);
    const { blockers, warnings } = await newCaseEligibility(tx, actor, input);
    if (blockers.length) throw new AppError(409, 'NOT_ELIGIBLE', blockers.join(' '));
    if (warnings.length && !input.note) {
      throw new AppError(409, 'NEEDS_CONFIRMATION', `${warnings.join(' ')} Cần ghi lý do.`);
    }
    const termYears = await defaultTermYears(tx);
    const today = todayIso();
    const end = toDate(today);
    end.setUTCFullYear(end.getUTCFullYear() + termYears);
    // Lần dự kiến: ngày và số quyết định được ghi khi hoàn thành bước Quyết định.
    const draft = await tx.appointment.create({
      data: {
        personId: input.personId,
        positionId: input.positionId,
        unitId: input.unitId,
        startDate: toDate(today),
        endDate: end,
        termYears,
        decisionNo: '',
        decisionDate: toDate(today),
        status: 'PROPOSED',
      },
    });
    const steps = stepsOf('NEW');
    const created = await tx.case.create({
      data: {
        type: 'NEW',
        appointmentId: draft.id,
        currentStep: steps[0]!.no,
        openNote: warnings.length ? input.note : null,
        steps: { create: steps.map((s) => ({ stepNo: s.no })) },
      },
    });
    await log(tx, actor, 'open', created.id, {
      type: 'NEW',
      appointmentId: draft.id,
      warnings,
      note: input.note,
    });
    return draft.id;
  });
}

export async function listNewCases(prisma: PrismaClient, actor: Actor, query: NewCaseQuery) {
  const persons: Prisma.PersonWhereInput[] = [viewableWhere(actor), { deactivatedAt: null }];
  if (query.q) {
    persons.push({ OR: [{ fullName: { contains: query.q } }, { nationalId: query.q }] });
  }
  const where: Prisma.CaseWhereInput = {
    type: 'NEW',
    deletedAt: null,
    appointment: { deletedAt: null, person: { AND: persons } },
  };
  const [total, rows] = await Promise.all([
    prisma.case.count({ where }),
    prisma.case.findMany({
      where,
      include: {
        steps: true,
        appointment: { include: { person: true, position: true, unit: true } },
      },
      orderBy: { id: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  const items: NewCaseRow[] = rows.map((c) => ({
    caseId: c.id,
    appointmentId: c.appointmentId,
    fullName: c.appointment.person.fullName,
    positionName: c.appointment.position.name,
    unitName: c.appointment.unit.name,
    caseStatus: c.status,
    currentStep: c.currentStep,
    currentStepStatus: c.steps.find((s) => s.stepNo === c.currentStep)?.status ?? null,
    createdAt: c.createdAt.toISOString(),
  }));
  return { total, items };
}
