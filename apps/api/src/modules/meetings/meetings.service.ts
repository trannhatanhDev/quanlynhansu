import {
  VOTE_BASE_LABELS,
  VOTE_CONCLUSION_LABELS,
  agreeRatio,
  conclusionMismatch,
  formatRatio,
  suggestConclusion,
  validateVotes,
  type MeetingDto,
  type MeetingInput,
  type MemberDto,
  type MemberInput,
  type VoteInput,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import type { Actor } from '../../lib/context.js';
import { assertEditable } from '../../workflow/reappointment.js';
import { findViewable, viewableWhere } from '../persons/persons.service.js';
import { loadCase, touchStep } from '../reappointments/reappointments.service.js';
import { findMeeting, loadMeetings, parseHeldAt } from './meetings.data.js';
import { meetingRows } from './meetings.render.js';

type Db = Prisma.TransactionClient;

export const MEETING_STEP = 5;
const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy hội nghị.');

const log = (
  db: Db,
  actor: Actor,
  action: string,
  meetingId: number,
  detail?: Prisma.InputJsonValue,
) =>
  audit(db, {
    userId: actor.userId,
    action,
    resource: 'meeting',
    resourceId: meetingId,
    detail,
    ip: actor.ip,
  });

/** Xem hội nghị của quy trình: người xem được hồ sơ của người được bổ nhiệm. */
export async function listForCase(prisma: PrismaClient, actor: Actor, caseId: number) {
  const row = await prisma.case.findFirst({
    where: { id: caseId, deletedAt: null },
    include: { appointment: true },
  });
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
  await findViewable(prisma, actor, row.appointment.personId);
  return loadMeetings(prisma, caseId);
}

/** Khoá quy trình, kiểm tra bước 5 còn sửa được. */
async function editableCase(db: Db, actor: Actor, caseId: number) {
  const { row, states, stepId } = await loadCase(db, actor, caseId);
  const state = assertEditable(row.status, states, MEETING_STEP);
  return { state, stepId: stepId(MEETING_STEP) };
}

/** Thành phần chọn từ hồ sơ cá nhân; tên và chức vụ được ghi lại tại thời điểm họp. */
async function resolveMembers(db: Db, actor: Actor, inputs: MemberInput[]): Promise<MemberDto[]> {
  const ids = inputs.map((m) => m.personId);
  if (new Set(ids).size !== ids.length) {
    throw new AppError(
      400,
      'DUPLICATE_MEMBER',
      'Một người không được chọn hai lần trong cùng danh sách.',
    );
  }
  if (ids.length === 0) return [];
  const people = await db.person.findMany({
    where: { AND: [viewableWhere(actor), { id: { in: ids } }] },
    select: {
      id: true,
      fullName: true,
      jobTitle: true,
      appointments: {
        where: { status: 'ACTIVE', deletedAt: null },
        include: { position: true },
      },
    },
  });
  return inputs.map((input) => {
    const person = people.find((p) => p.id === input.personId);
    if (!person)
      throw new AppError(400, 'UNKNOWN_PERSON', 'Có người không tồn tại hoặc ngoài phạm vi xem.');
    const position =
      person.appointments.map((a) => a.position.name).join(', ') || person.jobTitle || '';
    return { personId: person.id, name: person.fullName, position, role: input.role };
  });
}

async function activeType(db: Db, meetingTypeId: number, keep?: number) {
  const type = await db.meetingType.findFirst({ where: { id: meetingTypeId, deletedAt: null } });
  if (!type || (!type.active && type.id !== keep)) {
    throw new AppError(
      400,
      'UNKNOWN_MEETING_TYPE',
      'Loại hội nghị không tồn tại hoặc đã ngừng dùng.',
    );
  }
}

const meetingData = (
  input: MeetingInput,
  members: { participants: MemberDto[]; board: MemberDto[] },
) => ({
  meetingTypeId: input.meetingTypeId,
  heldAt: parseHeldAt(input.heldAt),
  location: input.location,
  chair: input.chair,
  secretary: input.secretary,
  members: members as unknown as Prisma.InputJsonValue,
});

export async function createMeeting(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
  input: MeetingInput,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const { state, stepId } = await editableCase(tx, actor, caseId);
    await activeType(tx, input.meetingTypeId);
    const members = {
      participants: await resolveMembers(tx, actor, input.participants),
      board: await resolveMembers(tx, actor, input.board),
    };
    const created = await tx.meeting.create({ data: { caseId, ...meetingData(input, members) } });
    await touchStep(tx, stepId, state);
    await log(tx, actor, 'create', created.id, { caseId, meetingTypeId: input.meetingTypeId });
    return created.id;
  });
}

/** Nạp hội nghị rồi khoá quy trình chứa nó. */
async function editableMeeting(db: Db, actor: Actor, id: number) {
  const meeting = await findMeeting(db, id);
  if (!meeting) throw notFound();
  return { meeting, ...(await editableCase(db, actor, meeting.caseId)) };
}

export async function updateMeeting(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  input: MeetingInput,
) {
  await prisma.$transaction(async (tx) => {
    const { meeting, state, stepId } = await editableMeeting(tx, actor, id);
    await activeType(tx, input.meetingTypeId, meeting.meetingTypeId);
    const members = {
      participants: await resolveMembers(tx, actor, input.participants),
      board: await resolveMembers(tx, actor, input.board),
    };
    // Đổi loại hội nghị đổi mẫu số nên kết luận đã xác nhận không còn đúng.
    if (input.meetingTypeId !== meeting.meetingTypeId && meeting.votes[0]) {
      await tx.vote.update({
        where: { id: meeting.votes[0].id },
        data: { conclusion: null, conclusionNote: null },
      });
    }
    await tx.meeting.update({ where: { id }, data: meetingData(input, members) });
    await touchStep(tx, stepId, state);
    await log(tx, actor, 'update', id);
  });
}

export async function deleteMeeting(prisma: PrismaClient, actor: Actor, id: number) {
  await prisma.$transaction(async (tx) => {
    await editableMeeting(tx, actor, id);
    const now = new Date();
    await tx.vote.updateMany({
      where: { meetingId: id, deletedAt: null },
      data: { deletedAt: now },
    });
    await tx.meeting.update({ where: { id }, data: { deletedAt: now } });
    await log(tx, actor, 'delete', id);
  });
}

export async function saveVote(prisma: PrismaClient, actor: Actor, id: number, input: VoteInput) {
  await prisma.$transaction(async (tx) => {
    const { meeting, state, stepId } = await editableMeeting(tx, actor, id);
    const { ratioBase } = meeting.type;
    const errors = validateVotes(input, ratioBase);
    if (errors.length) throw new AppError(400, 'INVALID_VOTES', errors.join(' '));
    const mismatch = conclusionMismatch(input, ratioBase);
    if (mismatch && !input.conclusionNote) {
      throw new AppError(
        409,
        'NEEDS_CONCLUSION_REASON',
        'Kết luận khác với tỷ lệ tính từ số phiếu. Cần ghi lý do.',
      );
    }
    const existing = meeting.votes[0];
    // Kết luận khớp số liệu thì không giữ lý do cũ.
    const data = { ...input, conclusionNote: mismatch ? input.conclusionNote : null };
    if (existing) await tx.vote.update({ where: { id: existing.id }, data });
    else await tx.vote.create({ data: { meetingId: id, ...data } });
    await touchStep(tx, stepId, state);
    await log(tx, actor, 'vote', id, {
      ...data,
      suggested: suggestConclusion(input, ratioBase),
    });
  });
}

export async function clearVote(prisma: PrismaClient, actor: Actor, id: number) {
  await prisma.$transaction(async (tx) => {
    await editableMeeting(tx, actor, id);
    await tx.vote.updateMany({
      where: { meetingId: id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await log(tx, actor, 'vote_clear', id);
  });
}

/** Xuất kết quả các hội nghị ra Excel (không dùng mẫu). */
export async function exportMeetings(
  prisma: PrismaClient,
  actor: Actor,
  caseId: number,
): Promise<{ buffer: Buffer; fileName: string }> {
  const row = await prisma.case.findFirst({
    where: { id: caseId, deletedAt: null },
    include: { appointment: { include: { person: true, position: true, unit: true } } },
  });
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
  const person = await findViewable(prisma, actor, row.appointment.personId);
  const meetings: MeetingDto[] = await loadMeetings(prisma, caseId);
  const rows = meetingRows(meetings);

  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Tổng hợp kết quả');
  sheet.addRow([`BẢNG TỔNG HỢP KẾT QUẢ HỘI NGHỊ, KIỂM PHIẾU`]).font = { bold: true, size: 13 };
  sheet.addRow([
    `${person.fullName} – ${row.appointment.position.name}, ${row.appointment.unit.name}`,
  ]);
  sheet.addRow([]);
  const headers = [
    'STT',
    'Hội nghị',
    'Thời gian',
    'Địa điểm',
    'Mẫu số tính tỷ lệ',
    'Được triệu tập',
    'Có mặt',
    'Phát ra',
    'Thu về',
    'Hợp lệ',
    'Không hợp lệ',
    'Đồng ý',
    'Không đồng ý',
    'Tỷ lệ đồng ý',
    'Kết luận',
  ];
  const head = sheet.addRow(headers);
  head.font = { bold: true };
  head.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  const numberOrBlank = (value: string) => (value === '' ? null : Number(value));
  meetings.forEach((m, index) => {
    const r = rows[index]!;
    const line = sheet.addRow([
      index + 1,
      m.typeName,
      r.thoi_gian_hop,
      m.location ?? '',
      m.ratioBase ? VOTE_BASE_LABELS[m.ratioBase] : '',
      numberOrBlank(r.trieu_tap!),
      numberOrBlank(r.co_mat!),
      numberOrBlank(r.phat_ra!),
      numberOrBlank(r.thu_ve!),
      numberOrBlank(r.hop_le!),
      numberOrBlank(r.khong_hop_le!),
      numberOrBlank(r.dong_y!),
      numberOrBlank(r.khong_dong_y!),
      m.vote ? formatRatio(agreeRatio(m.vote, m.ratioBase)) : '',
      m.vote?.conclusion ? VOTE_CONCLUSION_LABELS[m.vote.conclusion] : '',
    ]);
    line.alignment = { vertical: 'middle', wrapText: true };
  });
  sheet.columns.forEach((column, i) => {
    column.width = [6, 30, 24, 22, 20][i] ?? 14;
  });
  const lastRow = sheet.rowCount;
  for (let r = 4; r <= lastRow; r++) {
    sheet.getRow(r).eachCell((cell) => {
      cell.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });
  }
  await audit(prisma, {
    userId: actor.userId,
    action: 'export_meetings',
    resource: 'case',
    resourceId: caseId,
    ip: actor.ip,
  });
  const safeName = person.fullName.replace(/[\\/:*?"<>|]+/g, ' ').trim();
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: `Tong hop ket qua hoi nghi - ${safeName}.xlsx`,
  };
}
