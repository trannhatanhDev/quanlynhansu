import {
  DEFAULT_RETIREMENT_ROADMAP,
  retirementRoadmapSchema,
  appointmentStatusLabel,
  type RetirementRoadmap,
  type AppointmentDto,
  type AppointmentInput,
  type PersonDetail,
  type PersonInput,
  type PersonList,
  type PersonListItem,
  type PersonQuery,
  type PlanningInput,
  type RatingCode,
} from '@qlns/shared';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { inScope, type Actor } from '../../lib/context.js';
import { toDate, toDateOrNull, toIso, toIsoOrNull } from '../../lib/date.js';
import { addDays } from '../../rules/eligibility.js';
import { createPlanning } from '../planning/planning.service.js';
import { expandUnits } from '../auth/access.js';

type Db = Prisma.TransactionClient;

/** Truy vấn đã loại lần dự kiến (PROPOSED) nên chỉ còn đang giữ hoặc đã kết thúc. */
type HeldStatus = 'ACTIVE' | 'ENDED';

const include = {
  unit: true,
  ratings: { orderBy: { year: 'asc' } },
  appointments: {
    where: { deletedAt: null, status: { not: 'PROPOSED' } },
    include: {
      position: true,
      unit: true,
      cases: { where: { deletedAt: null, status: 'IN_PROGRESS' }, select: { id: true } },
    },
    orderBy: [{ status: 'asc' }, { startDate: 'desc' }],
  },
} satisfies Prisma.PersonInclude;
export type PersonRow = Prisma.PersonGetPayload<{ include: typeof include }>;

const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
const outOfScope = () =>
  new AppError(403, 'OUT_OF_SCOPE', 'Đơn vị nằm ngoài phạm vi bạn phụ trách.');

/** Xem được khi phụ trách đơn vị công tác chính hoặc đơn vị của chức vụ đang giữ. */
export function viewableWhere(actor: Actor): Prisma.PersonWhereInput {
  if (actor.unitScope === null) return { deletedAt: null };
  const ids = [...actor.unitScope];
  return {
    deletedAt: null,
    OR: [
      { unitId: { in: ids } },
      { appointments: { some: { unitId: { in: ids }, status: 'ACTIVE', deletedAt: null } } },
    ],
  };
}

/** Ngoài phạm vi xem thì trả 404 để không lộ việc hồ sơ tồn tại. */
export async function findViewable(prisma: Db, actor: Actor, id: number): Promise<PersonRow> {
  const person = await prisma.person.findFirst({
    where: { AND: [viewableWhere(actor), { id }] },
    include,
  });
  if (!person) throw notFound();
  return person;
}

/** Chỉ sửa được khi phụ trách đơn vị công tác chính và hồ sơ còn sử dụng. */
export async function findEditable(prisma: Db, actor: Actor, id: number): Promise<PersonRow> {
  const person = await findViewable(prisma, actor, id);
  assertEditable(actor, person);
  return person;
}

/** Hồ sơ người dùng đã được xem: có được sửa không. */
export function assertEditable(
  actor: Actor,
  person: { unitId: number | null; deactivatedAt: Date | null },
): void {
  if (!inScope(actor, person.unitId)) {
    throw new AppError(
      403,
      'OUT_OF_SCOPE',
      'Chỉ người phụ trách đơn vị công tác chính mới được sửa hồ sơ này.',
    );
  }
  if (person.deactivatedAt) {
    throw new AppError(409, 'DEACTIVATED', 'Hồ sơ đã ngừng sử dụng.');
  }
}

const toAppointmentDto = (a: PersonRow['appointments'][number]): AppointmentDto => ({
  id: a.id,
  positionId: a.positionId,
  positionName: a.position.name,
  unitId: a.unitId,
  unitName: a.unit.name,
  startDate: toIso(a.startDate),
  endDate: toIso(a.endDate),
  termYears: a.termYears,
  decisionNo: a.decisionNo,
  decisionSymbol: a.decisionSymbol,
  termLabel: a.termLabel,
  decisionDate: toIso(a.decisionDate),
  concurrent: a.concurrent,
  status: a.status as HeldStatus,
  statusDetail: a.statusDetail,
  statusText: a.statusText,
  statusLabel: appointmentStatusLabel({
    ...a,
    status: a.status as HeldStatus,
    processing: a.cases.length > 0,
  }),
});

export const toDetail = (actor: Actor, p: PersonRow): PersonDetail => ({
  id: p.id,
  nationalId: p.nationalId,
  fullName: p.fullName,
  gender: p.gender,
  dob: toIsoOrNull(p.dob),
  unitId: p.unitId,
  unitName: p.unit?.name ?? null,
  qualifications: p.qualifications,
  retirementDate: toIsoOrNull(p.retirementDate),
  jobCode: p.jobCode,
  jobTitle: p.jobTitle,
  partyMember: p.partyMember,
  partyJoinDate: toIsoOrNull(p.partyJoinDate),
  partyOfficialDate: toIsoOrNull(p.partyOfficialDate),
  politicalTheory: p.politicalTheory,
  ratings: p.ratings.map((r) => ({ year: r.year, rating: r.rating })),
  deactivated: !!p.deactivatedAt,
  inEditScope: inScope(actor, p.unitId),
  appointments: p.appointments.map(toAppointmentDto),
});

/** Đang giữ chức vụ. */
const HOLDING = { status: 'ACTIVE', deletedAt: null } satisfies Prisma.AppointmentWhereInput;
/** Đang trong quy hoạch (không tính người đã đưa ra khỏi quy hoạch). */
const IN_PLANNING = {
  deletedAt: null,
  status: { not: 'REMOVED' },
} satisfies Prisma.PlanningWhereInput;

export async function buildWhere(
  prisma: PrismaClient,
  actor: Actor,
  query: Omit<PersonQuery, 'page' | 'pageSize'>,
): Promise<Prisma.PersonWhereInput> {
  const filters: Prisma.PersonWhereInput[] = [
    viewableWhere(actor),
    { deactivatedAt: query.state === 'active' ? null : { not: null } },
  ];
  if (query.q) {
    filters.push({ OR: [{ fullName: { contains: query.q } }, { nationalId: query.q }] });
  }
  if (query.unitId) {
    const units = await prisma.unit.findMany({
      where: { deletedAt: null },
      select: { id: true, parentId: true },
    });
    const ids = [...expandUnits([query.unitId], units)];
    filters.push({
      OR: [
        { unitId: { in: ids } },
        { appointments: { some: { unitId: { in: ids }, status: 'ACTIVE', deletedAt: null } } },
      ],
    });
  }
  if (query.positionId) {
    filters.push({
      appointments: {
        some: { positionId: query.positionId, status: 'ACTIVE', deletedAt: null },
      },
    });
  }
  if (query.group === 'leaders') filters.push({ appointments: { some: HOLDING } });
  if (query.group === 'staff') filters.push({ appointments: { none: HOLDING } });
  if (query.planned === 'true') {
    if (!actor.permissions.has('planning:view')) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem quy hoạch.');
    }
    filters.push({ plannings: { some: IN_PLANNING } });
  }
  return { AND: filters };
}

/**
 * Id người đang giữ chức vụ của một trang, ai có nhiệm kỳ hết sớm nhất đứng trước;
 * trùng ngày thì theo họ tên. Prisma không sắp được theo giá trị nhỏ nhất của quan hệ.
 */
async function leaderPageIds(
  prisma: PrismaClient,
  where: Prisma.PersonWhereInput,
  query: PersonQuery,
): Promise<number[]> {
  const all = await prisma.person.findMany({
    where,
    select: { id: true, appointments: { where: HOLDING, select: { endDate: true } } },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
  });
  const start = (query.page - 1) * query.pageSize;
  return all
    .map((p) => ({ id: p.id, end: Math.min(...p.appointments.map((a) => a.endDate.getTime())) }))
    .sort((a, b) => a.end - b.end)
    .slice(start, start + query.pageSize)
    .map((p) => p.id);
}

export async function listPersons(
  prisma: PrismaClient,
  actor: Actor,
  query: PersonQuery,
): Promise<PersonList> {
  const where = await buildWhere(prisma, actor, query);
  const base = await buildWhere(prisma, actor, { ...query, group: 'all', positionId: undefined });
  const ids = query.group === 'leaders' ? await leaderPageIds(prisma, where, query) : null;
  const [total, leaders, staff, found] = await Promise.all([
    prisma.person.count({ where }),
    prisma.person.count({ where: { AND: [base, { appointments: { some: HOLDING } }] } }),
    prisma.person.count({ where: { AND: [base, { appointments: { none: HOLDING } }] } }),
    ids
      ? prisma.person.findMany({ where: { id: { in: ids } }, include })
      : prisma.person.findMany({
          where,
          include,
          orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
  ]);
  const rows = ids ? [...found].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) : found;
  // Quy hoạch là dữ liệu nhạy cảm: chỉ trả khi có quyền, và ghi nhật ký việc xem.
  const canSeePlanning = actor.permissions.has('planning:view');
  const plannings = canSeePlanning
    ? await prisma.planning.findMany({
        where: { ...IN_PLANNING, personId: { in: rows.map((p) => p.id) } },
        include: { position: true, unit: true, term: true },
      })
    : [];
  if (plannings.length > 0) {
    await audit(prisma, {
      userId: actor.userId,
      action: 'view_list',
      resource: 'planning',
      detail: { view: 'staff_list', rows: plannings.length },
      ip: actor.ip,
    });
  }
  const items: PersonListItem[] = rows.map((p) => ({
    qualifications: p.qualifications,
    partyMember: p.partyMember,
    politicalTheory: p.politicalTheory,
    plannings: canSeePlanning
      ? plannings
          .filter((x) => x.personId === p.id)
          .map((x) => ({
            positionName: x.position.name,
            unitName: x.unit.name,
            termName: x.term.name,
          }))
      : null,
    id: p.id,
    nationalId: p.nationalId,
    fullName: p.fullName,
    unitName: p.unit?.name ?? '',
    positions: p.appointments
      .filter((a) => a.status === 'ACTIVE')
      .map((a) => ({
        positionName: a.position.name,
        unitName: a.unit.name,
        endDate: toIso(a.endDate),
        statusLabel: appointmentStatusLabel({
          ...a,
          status: a.status as HeldStatus,
          processing: a.cases.length > 0,
        }),
      }))
      .sort((a, b) => a.endDate.localeCompare(b.endDate)),
    deactivated: !!p.deactivatedAt,
    inEditScope: inScope(actor, p.unitId),
  }));
  return { total, items, counts: { leaders, staff } };
}

const personData = (input: PersonInput) => ({
  nationalId: input.nationalId,
  fullName: input.fullName,
  gender: input.gender,
  dob: toDateOrNull(input.dob),
  unitId: input.unitId,
  qualifications: input.qualifications,
  retirementDate: toDateOrNull(input.retirementDate),
  jobCode: input.jobCode,
  jobTitle: input.jobTitle,
  partyMember: input.partyMember,
  // Bỏ đánh dấu đảng viên thì xoá luôn hai ngày.
  partyJoinDate: input.partyMember ? toDateOrNull(input.partyJoinDate) : null,
  partyOfficialDate: input.partyMember ? toDateOrNull(input.partyOfficialDate) : null,
  politicalTheory: input.politicalTheory,
});

export async function retirementRoadmap(db: Db): Promise<RetirementRoadmap> {
  const row = await db.setting.findUnique({ where: { key: 'retirement.age_roadmap' } });
  const parsed = retirementRoadmapSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : DEFAULT_RETIREMENT_ROADMAP;
}

/** Ghi xếp loại của các năm được gửi lên; rating null thì xoá xếp loại năm đó. */
async function saveRatings(db: Db, personId: number, ratings: PersonInput['ratings']) {
  const byYear = new Map(ratings.map((r) => [r.year, r.rating]));
  for (const [year, rating] of byYear) {
    if (rating === null) await db.personRating.deleteMany({ where: { personId, year } });
    else {
      await db.personRating.upsert({
        where: { personId_year: { personId, year } },
        update: { rating },
        create: { personId, year, rating },
      });
    }
  }
}

async function assertUnit(db: Db, unitId: number) {
  if (!(await db.unit.findFirst({ where: { id: unitId, deletedAt: null } }))) {
    throw new AppError(400, 'UNKNOWN_UNIT', 'Đơn vị không tồn tại.');
  }
}

async function assertNationalIdFree(db: Db, nationalId: string, id?: number) {
  const clash = await db.person.findFirst({
    where: { nationalId, ...(id && { id: { not: id } }) },
  });
  if (clash) {
    throw new AppError(
      409,
      'DUPLICATE',
      clash.deletedAt
        ? 'Số CCCD thuộc một hồ sơ đã xoá. Dùng "Thêm hồ sơ" hoặc nhập Excel để lập lại số này.'
        : 'Số CCCD đã có trong hệ thống.',
    );
  }
}

/** Chỉ nhận trình độ đang dùng trong danh mục; giữ nguyên giá trị cũ thì vẫn lưu được. */
async function assertQualification(db: Db, value: string | null, current?: string | null) {
  if (!value || value === current) return;
  if (
    !(await db.qualification.findFirst({ where: { name: value, active: true, deletedAt: null } }))
  ) {
    throw new AppError(
      400,
      'UNKNOWN_QUALIFICATION',
      `Trình độ "${value}" không có trong danh mục.`,
    );
  }
}

/** Giữ position_history (dữ liệu timeline) khớp với lần bổ nhiệm. */
export async function syncHistory(db: Db, appointmentId: number) {
  const a = await db.appointment.findUniqueOrThrow({
    where: { id: appointmentId },
    include: { positionHistory: true },
  });
  const data = {
    personId: a.personId,
    positionId: a.positionId,
    unitId: a.unitId,
    fromDate: a.startDate,
    toDate: a.status === 'ENDED' ? a.endDate : null,
    concurrent: a.concurrent,
    sourceAppointmentId: a.id,
  };
  const history = a.positionHistory[0];
  if (history) await db.positionHistory.update({ where: { id: history.id }, data });
  else await db.positionHistory.create({ data });
}

/**
 * Khoá hồ sơ trong giao dịch để các thao tác đổi lần bổ nhiệm của một người chạy tuần tự.
 * Phải là câu lệnh đầu tiên của giao dịch: đọc trước khi khoá thì các lần đọc sau vẫn thấy
 * dữ liệu cũ (REPEATABLE READ) và việc kiểm tra trùng không còn tác dụng.
 */
export async function lockPerson(db: Db, personId: number): Promise<void> {
  await db.$queryRaw`SELECT id FROM persons WHERE id = ${personId} FOR UPDATE`;
}

const OPEN_CASE = {
  type: 'REAPPOINT',
  deletedAt: null,
  status: { in: ['IN_PROGRESS', 'SUSPENDED'] },
} satisfies Prisma.CaseWhereInput;

/** Hạn hoàn thành bước 1 theo ngày hết nhiệm kỳ. */
export async function notifyDueDate(db: Db, endDate: string): Promise<Date> {
  const row = await db.setting.findUnique({ where: { key: 'reappointment.notify_due_days' } });
  if (!row) {
    throw new AppError(500, 'MISSING_SETTING', 'Thiếu cấu hình reappointment.notify_due_days.');
  }
  return toDate(addDays(endDate, -Number(row.value)));
}

/** Không kết thúc tay một lần bổ nhiệm đang có quy trình: quy trình sẽ bị bỏ lơ lửng. */
async function assertNoOpenCase(db: Db, appointmentIds: number[], exceptCaseId?: number) {
  const open = await db.case.findFirst({
    where: {
      ...OPEN_CASE,
      appointmentId: { in: appointmentIds },
      ...(exceptCaseId && { id: { not: exceptCaseId } }),
    },
  });
  if (open) {
    throw new AppError(
      409,
      'CASE_OPEN',
      'Lần bổ nhiệm đang giữ có quy trình bổ nhiệm lại chưa đóng. Hãy hoàn thành hoặc kết thúc quy trình đó trước.',
    );
  }
}

const alreadyHeld = () =>
  new AppError(409, 'ALREADY_HELD', 'Người này đang giữ đúng chức vụ, đơn vị này ở lần khác.');

/**
 * Thêm một lần bổ nhiệm. Cùng người, chức vụ, đơn vị: lần có ngày bổ nhiệm mới nhất
 * là "đang giữ", các lần cũ hơn chuyển "đã kết thúc". `fromCaseId`: quy trình đang ra quyết định.
 */
export async function addAppointment(
  db: Db,
  personId: number,
  input: AppointmentInput,
  fromCaseId?: number,
): Promise<number> {
  await assertUnit(db, input.unitId);
  // Quy trình mở từ khi chức vụ còn dùng thì vẫn ra được quyết định sau khi ngừng sử dụng.
  const position = await db.position.findFirst({
    where: { id: input.positionId, deletedAt: null, ...(!fromCaseId && { active: true }) },
  });
  if (!position) {
    throw new AppError(400, 'UNKNOWN_POSITION', 'Chức vụ không có trong danh mục đang sử dụng.');
  }
  const same = {
    personId,
    positionId: input.positionId,
    unitId: input.unitId,
    deletedAt: null,
    status: { not: 'PROPOSED' as const },
  };
  const startDate = toDate(input.startDate);
  if (await db.appointment.findFirst({ where: { ...same, startDate } })) {
    throw new AppError(409, 'DUPLICATE', 'Lần bổ nhiệm này đã có trong hồ sơ.');
  }
  const newer = await db.appointment.findFirst({
    where: { ...same, startDate: { gt: startDate } },
  });
  const status = input.status ?? (newer ? 'ENDED' : 'ACTIVE');
  const held = await db.appointment.findMany({ where: { ...same, status: 'ACTIVE' } });
  if (status === 'ACTIVE' && held.some((a) => a.startDate > startDate)) throw alreadyHeld();
  const older = held.filter((a) => a.startDate < startDate);
  await assertNoOpenCase(
    db,
    older.map((a) => a.id),
    fromCaseId,
  );

  const created = await db.appointment.create({
    data: {
      ...input,
      personId,
      startDate,
      endDate: toDate(input.endDate),
      decisionSymbol: input.decisionSymbol,
      termLabel: input.termLabel,
      decisionDate: toDate(input.decisionDate),
      status,
    },
  });
  // Đã có lần sau (kể cả lần đó cũng đã kết thúc) thì lần trước không còn "đang giữ".
  for (const { id } of older) {
    await db.appointment.update({
      where: { id },
      data: { status: 'ENDED', statusDetail: null, statusText: null },
    });
    await syncHistory(db, id);
  }
  await syncHistory(db, created.id);
  return created.id;
}

export async function createPersonRecord(
  db: Db,
  actor: Actor,
  person: PersonInput,
  appointment: AppointmentInput | null,
): Promise<number> {
  if (!inScope(actor, person.unitId)) throw outOfScope();
  await assertUnit(db, person.unitId);
  // Hồ sơ đã xoá cùng số CCCD được lập lại bằng thông tin mới.
  const removed = await db.person.findFirst({
    where: { nationalId: person.nationalId, deletedAt: { not: null } },
  });
  await assertNationalIdFree(db, person.nationalId, removed?.id);
  await assertQualification(db, person.qualifications);
  const { id } = removed
    ? await db.person.update({
        where: { id: removed.id },
        data: { ...personData(person), deletedAt: null, deactivatedAt: null },
      })
    : await db.person.create({ data: personData(person) });
  if (removed) await db.personRating.deleteMany({ where: { personId: id } });
  await saveRatings(db, id, person.ratings);
  if (appointment) await addAppointment(db, id, appointment);
  return id;
}

const log = (db: Db, actor: Actor, action: string, resourceId: number, resource = 'person') =>
  audit(db, { userId: actor.userId, action, resource, resourceId, ip: actor.ip });

export async function createPerson(
  prisma: PrismaClient,
  actor: Actor,
  person: PersonInput,
  appointment: AppointmentInput | null,
  planning: PlanningInput | null = null,
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    const id = await createPersonRecord(tx, actor, person, appointment);
    if (planning) await createPlanning(tx, actor, id, planning);
    await log(tx, actor, 'create', id);
    return toDetail(actor, await findViewable(tx, actor, id));
  });
}

/** Thêm xếp loại của một năm; năm đã có thì thay. Lịch sử mọi năm được giữ lại. */
export async function setRating(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  entry: { year: number; rating: RatingCode },
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    await findEditable(tx, actor, id);
    await saveRatings(tx, id, [entry]);
    await log(tx, actor, 'set_rating', id);
    return toDetail(actor, await findViewable(tx, actor, id));
  });
}

export async function deleteRating(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  year: number,
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    await findEditable(tx, actor, id);
    await tx.personRating.deleteMany({ where: { personId: id, year } });
    await log(tx, actor, 'delete_rating', id);
    return toDetail(actor, await findViewable(tx, actor, id));
  });
}

export async function updatePerson(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  input: PersonInput,
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    const current = await findEditable(tx, actor, id);
    await assertQualification(tx, input.qualifications, current.qualifications);
    if (!inScope(actor, input.unitId)) throw outOfScope();
    await assertUnit(tx, input.unitId);
    await assertNationalIdFree(tx, input.nationalId, id);
    await tx.person.update({ where: { id }, data: personData(input) });
    await saveRatings(tx, id, input.ratings);
    await log(tx, actor, 'update', id);
    return toDetail(actor, await findViewable(tx, actor, id));
  });
}

export async function setDeactivated(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  deactivated: boolean,
): Promise<void> {
  const person = await findViewable(prisma, actor, id);
  if (!inScope(actor, person.unitId)) throw outOfScope();
  await prisma.person.update({
    where: { id },
    data: { deactivatedAt: deactivated ? new Date() : null },
  });
  await log(prisma, actor, deactivated ? 'deactivate' : 'reactivate', id);
}

export async function createAppointment(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
  input: AppointmentInput,
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    await lockPerson(tx, personId);
    await findEditable(tx, actor, personId);
    const id = await addAppointment(tx, personId, input);
    await log(tx, actor, 'create', id, 'appointment');
    return toDetail(actor, await findViewable(tx, actor, personId));
  });
}

export async function updateAppointment(
  prisma: PrismaClient,
  actor: Actor,
  personId: number,
  appointmentId: number,
  input: AppointmentInput,
): Promise<PersonDetail> {
  return prisma.$transaction(async (tx) => {
    await lockPerson(tx, personId);
    const person = await findEditable(tx, actor, personId);
    const current = person.appointments.find((a) => a.id === appointmentId);
    if (!current) throw notFound();
    await assertUnit(tx, input.unitId);
    // Giữ nguyên chức vụ đã ngừng sử dụng thì vẫn sửa được.
    if (input.positionId !== current.positionId) {
      const position = await tx.position.findFirst({
        where: { id: input.positionId, deletedAt: null, active: true },
      });
      if (!position) {
        throw new AppError(400, 'UNKNOWN_POSITION', 'Chức vụ không có trong danh mục đang dùng.');
      }
    }
    const status = input.status ?? current.status;
    const moved = input.positionId !== current.positionId || input.unitId !== current.unitId;
    // Chỉ xét khi có thay đổi, để hồ sơ trùng từ trước vẫn sửa được.
    const others = person.appointments.filter(
      (a) =>
        a.id !== appointmentId && a.positionId === input.positionId && a.unitId === input.unitId,
    );
    if (
      (moved || input.startDate !== toIso(current.startDate)) &&
      others.some((a) => toIso(a.startDate) === input.startDate)
    ) {
      throw new AppError(409, 'DUPLICATE', 'Lần bổ nhiệm này đã có trong hồ sơ.');
    }
    if (
      status === 'ACTIVE' &&
      (moved || current.status !== 'ACTIVE') &&
      others.some((a) => a.status === 'ACTIVE')
    ) {
      throw alreadyHeld();
    }
    if (status === 'ENDED' && current.status === 'ACTIVE') {
      await assertNoOpenCase(tx, [appointmentId]);
    }
    await tx.appointment.update({
      where: { id: appointmentId },
      data: {
        ...input,
        startDate: toDate(input.startDate),
        endDate: toDate(input.endDate),
        decisionSymbol: input.decisionSymbol,
        termLabel: input.termLabel,
        decisionDate: toDate(input.decisionDate),
      },
    });
    if (input.endDate !== toIso(current.endDate)) {
      await tx.case.updateMany({
        where: { ...OPEN_CASE, appointmentId },
        data: { notifyDue: await notifyDueDate(tx, input.endDate) },
      });
    }
    await syncHistory(tx, appointmentId);
    await log(tx, actor, 'update', appointmentId, 'appointment');
    return toDetail(actor, await findViewable(tx, actor, personId));
  });
}
