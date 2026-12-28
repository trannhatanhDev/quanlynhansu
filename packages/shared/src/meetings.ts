/** Hội nghị, phiếu và kết quả của bước 5 (CLAUDE.md mục 4.3). Hàm thuần, dùng chung web và api. */
import { z } from 'zod';

export const VOTE_BASES = ['PRESENT', 'SUMMONED'] as const;
export type VoteBase = (typeof VOTE_BASES)[number];
export const VOTE_BASE_LABELS: Record<VoteBase, string> = {
  PRESENT: 'Số có mặt',
  SUMMONED: 'Số được triệu tập',
};

export const VOTE_CONCLUSIONS = ['ABOVE_HALF', 'EQUAL_HALF', 'BELOW_HALF'] as const;
export type VoteConclusionCode = (typeof VOTE_CONCLUSIONS)[number];
export const VOTE_CONCLUSION_LABELS: Record<VoteConclusionCode, string> = {
  ABOVE_HALF: 'Trên 50%',
  EQUAL_HALF: 'Đúng 50%',
  BELOW_HALF: 'Dưới 50%',
};

export interface VoteFigures {
  summoned: number;
  present: number;
  issued: number;
  collected: number;
  valid: number;
  invalid: number;
  agree: number;
  disagree: number;
}

export const VOTE_FIELDS: { key: keyof VoteFigures; label: string }[] = [
  { key: 'summoned', label: 'Số được triệu tập' },
  { key: 'present', label: 'Số có mặt' },
  { key: 'issued', label: 'Số phiếu phát ra' },
  { key: 'collected', label: 'Số phiếu thu về' },
  { key: 'valid', label: 'Số phiếu hợp lệ' },
  { key: 'invalid', label: 'Số phiếu không hợp lệ' },
  { key: 'agree', label: 'Số phiếu đồng ý' },
  { key: 'disagree', label: 'Số phiếu không đồng ý' },
];

/**
 * Các ràng buộc giữa số liệu; trả về danh sách lỗi, rỗng là hợp lệ. Loại hội nghị tính tỷ lệ
 * trên số có mặt thì chỉ người có mặt được phát phiếu; các loại khác chỉ người được triệu tập.
 */
export function validateVotes(v: VoteFigures, base: VoteBase | null = null): string[] {
  const errors: string[] = [];
  if (v.present > v.summoned) errors.push('Số có mặt không được lớn hơn số được triệu tập.');
  if (v.issued > v.summoned) {
    errors.push('Số phiếu phát ra không được lớn hơn số được triệu tập.');
  } else if (base === 'PRESENT' && v.issued > v.present) {
    errors.push('Số phiếu phát ra không được lớn hơn số có mặt.');
  }
  if (v.collected > v.issued) errors.push('Số phiếu thu về không được lớn hơn số phiếu phát ra.');
  if (v.valid + v.invalid !== v.collected) {
    errors.push('Số phiếu hợp lệ cộng không hợp lệ phải bằng số phiếu thu về.');
  }
  if (v.agree + v.disagree !== v.valid) {
    errors.push('Số phiếu đồng ý cộng không đồng ý phải bằng số phiếu hợp lệ.');
  }
  return errors;
}

/** Mẫu số theo loại hội nghị; null khi loại hội nghị chưa có quy định. */
export function ratioDenominator(v: VoteFigures, base: VoteBase | null): number | null {
  if (!base) return null;
  return base === 'PRESENT' ? v.present : v.summoned;
}

/** Tỷ lệ đồng ý tính theo %, null khi chưa có mẫu số. */
export function agreeRatio(v: VoteFigures, base: VoteBase | null): number | null {
  const denominator = ratioDenominator(v, base);
  return denominator ? (v.agree / denominator) * 100 : null;
}

/** So sánh bằng số nguyên để không sai số khi đúng 50%. */
export function suggestConclusion(
  v: VoteFigures,
  base: VoteBase | null,
): VoteConclusionCode | null {
  const denominator = ratioDenominator(v, base);
  if (!denominator) return null;
  const twice = v.agree * 2;
  if (twice > denominator) return 'ABOVE_HALF';
  return twice === denominator ? 'EQUAL_HALF' : 'BELOW_HALF';
}

/** Kết luận được chọn khác với tỷ lệ tính từ số phiếu; false khi chưa đủ căn cứ để so. */
export function conclusionMismatch(
  v: VoteFigures & { conclusion: VoteConclusionCode | null },
  base: VoteBase | null,
): boolean {
  const suggested = suggestConclusion(v, base);
  return v.conclusion !== null && suggested !== null && v.conclusion !== suggested;
}

/** Cảnh báo (không chặn) khi kết quả không vượt quá một nửa. */
export function conclusionWarning(conclusion: VoteConclusionCode | null): string | null {
  if (conclusion === 'EQUAL_HALF') return 'Tỷ lệ đồng ý đúng 50%, cần xem xét theo quy định.';
  if (conclusion === 'BELOW_HALF') return 'Tỷ lệ đồng ý dưới 50%, cần xem xét theo quy định.';
  return null;
}

export const formatRatio = (ratio: number | null) =>
  ratio === null ? '' : `${ratio.toFixed(2).replace('.', ',')}%`;

// ---------------------------------------------------------------------------
// Danh mục loại hội nghị
// ---------------------------------------------------------------------------

export const meetingTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{2,32}$/, 'Mã gồm 2–32 ký tự: chữ hoa, số, dấu _'),
  name: z.string({ error: 'Bắt buộc nhập' }).trim().min(1, 'Bắt buộc nhập').max(191),
  ratioBase: z
    .enum(VOTE_BASES)
    .nullish()
    .transform((v) => v ?? null),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
});
export type MeetingTypeInput = z.infer<typeof meetingTypeSchema>;

export interface MeetingTypeDto {
  id: number;
  code: string;
  name: string;
  ratioBase: VoteBase | null;
  sortOrder: number;
  active: boolean;
}

// ---------------------------------------------------------------------------
// Hội nghị của hồ sơ
// ---------------------------------------------------------------------------

export const optionalLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Tối đa ${max} ký tự`)
    .nullish()
    .transform((v) => v || null);

const member = z.object({
  personId: z.number().int().positive(),
  /** Vai trò trong hội nghị hoặc ban kiểm phiếu, ví dụ "Trưởng ban". */
  role: optionalLine(64),
});
export type MemberInput = z.infer<typeof member>;

export const meetingSchema = z.object({
  meetingTypeId: z.number({ error: 'Bắt buộc chọn' }).int().positive(),
  /** Thời gian họp dạng YYYY-MM-DDTHH:mm (giờ địa phương). */
  heldAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Thời gian không hợp lệ')
    .nullish()
    .transform((v) => v ?? null),
  location: optionalLine(255),
  chair: optionalLine(191),
  secretary: optionalLine(191),
  participants: z.array(member).max(200).default([]),
  board: z.array(member).max(50).default([]),
});
export type MeetingInput = z.infer<typeof meetingSchema>;

const count = z
  .number({ error: 'Bắt buộc nhập' })
  .int('Phải là số nguyên')
  .min(0, 'Không âm')
  .max(100000);
export const voteSchema = z
  .object({
    summoned: count,
    present: count,
    issued: count,
    collected: count,
    valid: count,
    invalid: count,
    agree: count,
    disagree: count,
    conclusion: z
      .enum(VOTE_CONCLUSIONS)
      .nullish()
      .transform((v) => v ?? null),
    /** Lý do, bắt buộc khi kết luận khác với tỷ lệ tính từ số phiếu. */
    conclusionNote: optionalLine(500),
  })
  .superRefine((v, ctx) => {
    for (const message of validateVotes(v)) ctx.addIssue({ code: 'custom', message });
  });
export type VoteInput = z.infer<typeof voteSchema>;

export interface MemberDto {
  personId: number;
  name: string;
  position: string;
  role: string | null;
}

export interface VoteDto extends VoteFigures {
  conclusion: VoteConclusionCode | null;
  conclusionNote: string | null;
}

export interface MeetingDto {
  id: number;
  meetingTypeId: number;
  typeCode: string;
  typeName: string;
  ratioBase: VoteBase | null;
  heldAt: string | null;
  location: string | null;
  chair: string | null;
  secretary: string | null;
  participants: MemberDto[];
  board: MemberDto[];
  vote: VoteDto | null;
}

/** Hội nghị đã đủ kết quả: có số liệu phiếu và kết luận đã được xác nhận. */
export const isMeetingComplete = (m: { vote: { conclusion: VoteConclusionCode | null } | null }) =>
  m.vote !== null && m.vote.conclusion !== null;
