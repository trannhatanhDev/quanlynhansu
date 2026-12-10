import {
  DECISION_STEP,
  REAPPOINT_STEPS,
  type CaseDto,
  type CompleteCaseInput,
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
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { inScope, type Actor } from '../../lib/context.js';
import { todayIso, toDate, toDateOrNull, toIso, toIsoOrNull } from '../../lib/date.js';
import { addDays, checkEligibility, daysBetween } from '../../rules/eligibility.js';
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
import { meetingCounts } from '../meetings/meetings.data.js';
import {
  addAppointment,
  findEditable,
  findViewable,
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
  const today = todayIso();
  const missing = await missingEvidence(
    prisma,
    rows.map((a) => a.id),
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
    caseStatus: a.cases[0]?.status ?? null,
    currentStep: a.cases[0]?.currentStep ?? null,
    currentStepStatus: stepOfCase(a.cases[0])?.status ?? null,
    currentStepNeedsReview: stepOfCase(a.cases[0])?.needsReview ?? false,
    inEditScope: inScope(actor, a.person.unitId),
    previousIncomplete: missing.has(a.id),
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
): StepState {
  const input = step.externalDocs[0];
  return {
    stepNo: step.stepNo,
    status: step.status,
    needsReview: step.needsReview,
    evidenceCount,
    skipped: step.parts.filter((p) => p.state === 'SKIPPED').map((p) => p.part as StepPartCode),
    ...(meetings && { meetings }),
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
    toState(s, files.filter((f) => f.ownerId === s.id).length, s.stepNo === 5 ? counts : undefined),
  );
  return {
    id: row.id,
    appointmentId: row.appointmentId,
    status: row.status,
    currentStep: row.currentStep,
    notifyDue: toIsoOrNull(row.notifyDue),
    openNote: row.openNote,
    stopReason: row.stopReason,
    createdAt: row.createdAt.toISOString(),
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
  const result = checkEligibility({
    today: todayIso(),
    endDate: toIso(appointment.endDate),
    termYears: appointment.termYears,
    retirementDate: toIsoOrNull(appointment.person.retirementDate),
    minMonthsByTerm: await setting(db, 'retirement.min_months_by_term'),
    suspensions: appointment.suspensions.map((s) => ({
      reasonType: s.reasonType,
      fromDate: toIso(s.fromDate),
      toDate: toIsoOrNull(s.toDate),
    })),
  });
  if (appointment.status !== 'ACTIVE') {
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
  const suspensions = await prisma.caseSuspension.findMany({
    where: { appointmentId, deletedAt: null },
    orderBy: { fromDate: 'desc' },
  });
  return {
    appointmentId,
    personId: person.id,
    fullName: person.fullName,
    positionName: appointment.position.name,
    unitName: appointment.unit.name,
    startDate: toIso(appointment.startDate),
    endDate: toIso(appointment.endDate),
    daysLeft: daysBetween(todayIso(), toIso(appointment.endDate)),
    inEditScope: inScope(actor, person.unitId),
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
      cases.filter((c) => !isCurrent(c)).map((c) => toCaseDto(prisma, c)),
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
  return prisma.$transaction(async (tx) => {
    const { appointment } = await findAppointment(tx, actor, appointmentId, true);
    // Khoá dòng để hai người bấm cùng lúc không tạo hai quy trình.
    await tx.$queryRaw`SELECT id FROM appointments WHERE id = ${appointmentId} FOR UPDATE`;
    const existing = await tx.case.findFirst({
      where: { appointmentId, deletedAt: null, status: { in: [...OPEN_STATUSES] } },
    });
    if (existing) throw new AppError(409, 'CASE_EXISTS', 'Đã có quy trình đang mở.');

    const { blockers, warnings } = await eligibilityOf(tx, appointmentId);
    if (blockers.length) throw new AppError(409, 'NOT_ELIGIBLE', blockers.join(' '));
    if (warnings.length && !note) {
      throw new AppError(409, 'NEEDS_CONFIRMATION', `${warnings.join(' ')} Cần ghi lý do.`);
    }
    const notifyDays = await setting<number>(tx, 'reappointment.notify_due_days');
    const created = await tx.case.create({
      data: {
        appointmentId,
        notifyDue: toDate(addDays(toIso(appointment.endDate), -notifyDays)),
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
  await findAppointment(prisma, actor, appointmentId, true);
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

/** Nạp quy trình, kiểm tra phạm vi và khoá dòng để thao tác tuần tự. */
export async function loadCase(db: Db, actor: Actor, caseId: number) {
  await db.$queryRaw`SELECT id FROM cases WHERE id = ${caseId} FOR UPDATE`;
  const row = await db.case.findFirst({
    where: { id: caseId, deletedAt: null },
    include: { ...caseInclude, appointment: true },
  });
  if (!row) throw notFound();
  const person = await findViewable(db, actor, row.appointment.personId);
  if (!inScope(actor, person.unitId)) {
    throw new AppError(403, 'OUT_OF_SCOPE', 'Hồ sơ ngoài phạm vi đơn vị bạn phụ trách xử lý.');
  }
  const files = await stepFiles(
    db,
    row.steps.map((s) => s.id),
  );
  const counts = await meetingCounts(db, row.id);
  const states = row.steps.map((s) =>
    toState(s, files.filter((f) => f.ownerId === s.id).length, s.stepNo === 5 ? counts : undefined),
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

export async function completeStep(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  stepNo: number,
  confirmation: { confirm: boolean; note: string; appointConfirm?: boolean },
) {
  await prisma.$transaction((tx) => finishStep(tx, actor, caseId, stepNo, confirmation));
}

async function finishStep(
  tx: Db,
  actor: Actor,
  caseId: number,
  stepNo: number,
  confirmation: { confirm: boolean; note: string; appointConfirm?: boolean },
) {
  const { row, states, stepId } = await loadCase(tx, actor, caseId);
  assertCanComplete(row.status, states, stepNo, confirmation);
  let createdAppointmentId: number | null = null;
  if (stepNo === DECISION_STEP) {
    createdAppointmentId = await appointFromDecision(
      tx,
      row,
      states.find((s) => s.stepNo === stepNo)!,
      confirmation.appointConfirm === true,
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
  await prisma.$transaction(async (tx) => {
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
    });
  });
}

/** Tạo lần bổ nhiệm mới từ quyết định ở bước 8; lần cũ chuyển "đã kết thúc", lịch sử được cập nhật. */
async function appointFromDecision(
  tx: Db,
  row: Awaited<ReturnType<typeof loadCase>>['row'],
  state: StepState,
  confirmed: boolean,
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
  return addAppointment(tx, old.personId, {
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
  });
}

/** Admin mở lại bước 8 đã hoàn thành: hoàn tác lần bổ nhiệm vừa tạo, khôi phục lần cũ. */
async function revertDecision(tx: Db, row: Awaited<ReturnType<typeof loadCase>>['row']) {
  const resultId = row.resultAppointmentId;
  if (resultId) {
    const now = new Date();
    await tx.appointment.update({ where: { id: resultId }, data: { deletedAt: now } });
    await tx.positionHistory.updateMany({
      where: { sourceAppointmentId: resultId },
      data: { deletedAt: now },
    });
  }
  await tx.appointment.update({ where: { id: row.appointmentId }, data: { status: 'ACTIVE' } });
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
  await prisma.$transaction(async (tx) => {
    const { row, states, stepId } = await loadCase(tx, actor, caseId);
    let caseStatus = row.status;
    if (row.status === 'COMPLETED' && stepNo === DECISION_STEP) {
      // Mở lại bước 8 của quy trình đã đóng hoàn tác lần bổ nhiệm mới nên chỉ admin làm được.
      if (actor.roleCode !== 'ADMIN') {
        throw new AppError(403, 'ADMIN_ONLY', 'Chỉ quản trị viên mở lại được bước 8.');
      }
      await revertDecision(tx, row);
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
    const { row } = await loadCase(tx, actor, caseId);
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
