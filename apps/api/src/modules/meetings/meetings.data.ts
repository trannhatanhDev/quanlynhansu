/** Đọc hội nghị, phiếu của một quy trình và đổi sang dạng trả về cho web. */
import {
  conclusionMismatch,
  isMeetingComplete,
  suggestConclusion,
  type MeetingDto,
  type MemberDto,
  type VoteBase,
  type VoteConclusionCode,
} from '@qlns/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { MeetingCounts } from '../../workflow/reappointment.js';

type Db = Prisma.TransactionClient;

const include = {
  type: true,
  votes: { where: { deletedAt: null }, orderBy: { id: 'desc' }, take: 1 },
} satisfies Prisma.MeetingInclude;
export type MeetingRow = Prisma.MeetingGetPayload<{ include: typeof include }>;

export interface StoredMembers {
  participants: MemberDto[];
  board: MemberDto[];
}

export function readMembers(json: Prisma.JsonValue | null): StoredMembers {
  const value = (json ?? {}) as Partial<StoredMembers>;
  return {
    participants: Array.isArray(value.participants) ? value.participants : [],
    board: Array.isArray(value.board) ? value.board : [],
  };
}

/** Thời gian họp lưu như giờ địa phương trong cột DATETIME (không đổi múi giờ). */
export const heldAtText = (date: Date | null) => (date ? date.toISOString().slice(0, 16) : null);
export const parseHeldAt = (text: string | null) => (text ? new Date(`${text}:00Z`) : null);

export function toMeetingDto(row: MeetingRow): MeetingDto {
  const vote = row.votes[0];
  const members = readMembers(row.members);
  return {
    id: row.id,
    meetingTypeId: row.meetingTypeId,
    typeCode: row.type.code,
    typeName: row.type.name,
    ratioBase: row.type.ratioBase as VoteBase | null,
    heldAt: heldAtText(row.heldAt),
    location: row.location,
    chair: row.chair,
    secretary: row.secretary,
    participants: members.participants,
    board: members.board,
    vote: vote
      ? {
          summoned: vote.summoned,
          present: vote.present,
          issued: vote.issued,
          collected: vote.collected,
          valid: vote.valid,
          invalid: vote.invalid,
          agree: vote.agree,
          disagree: vote.disagree,
          conclusion: vote.conclusion as VoteConclusionCode | null,
          conclusionNote: vote.conclusionNote,
        }
      : null,
  };
}

export async function loadMeetings(db: Db, caseId: number): Promise<MeetingDto[]> {
  const rows = await db.meeting.findMany({
    where: { caseId, deletedAt: null },
    include,
    orderBy: [{ type: { sortOrder: 'asc' } }, { heldAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toMeetingDto);
}

export async function findMeeting(db: Db, id: number): Promise<MeetingRow | null> {
  return db.meeting.findFirst({ where: { id, deletedAt: null }, include });
}

export async function meetingCounts(db: Db, caseId: number): Promise<MeetingCounts> {
  const meetings = await loadMeetings(db, caseId);
  const done = meetings.filter(isMeetingComplete);
  return {
    total: meetings.length,
    incomplete: meetings.length - done.length,
    // Xét cả tỷ lệ tính từ số phiếu, không chỉ kết luận người xử lý đã chọn.
    notAbove: done.filter(
      (m) =>
        m.vote!.conclusion !== 'ABOVE_HALF' ||
        (suggestConclusion(m.vote!, m.ratioBase) ?? 'ABOVE_HALF') !== 'ABOVE_HALF',
    ).length,
    mismatch: done.filter((m) => conclusionMismatch(m.vote!, m.ratioBase)).length,
  };
}
