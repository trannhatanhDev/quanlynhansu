/**
 * Thành phần hồ sơ bổ nhiệm, bổ nhiệm lại (CLAUDE.md mục 4.4): khoản 1–10 Điều 34 và Điều 40
 * Nghị định 259/2026/NĐ-CP. Danh mục và thời hạn hiệu lực nằm trong CSDL, sửa ở trang Quản trị.
 */
import { z } from 'zod';
import { isoDate } from './schemas.js';

export const checklistItemSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z0-9_]{2,32}$/, 'Mã gồm 2–32 ký tự: chữ hoa, số, dấu _'),
  name: z.string({ error: 'Bắt buộc nhập' }).trim().min(1, 'Bắt buộc nhập').max(255),
  description: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v || null),
  /** Số tháng còn hiệu lực kể từ ngày lập; null = không quy định. */
  validityMonths: z
    .number()
    .int()
    .min(1, 'Từ 1 đến 120 tháng')
    .max(120, 'Từ 1 đến 120 tháng')
    .nullish()
    .transform((v) => v ?? null),
  /** Bổ nhiệm lại không bắt buộc có nếu không phát sinh nội dung mới. */
  optionalOnReappoint: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
});
export type ChecklistItemInput = z.infer<typeof checklistItemSchema>;
export type ChecklistItemDto = ChecklistItemInput & { id: number };

/** Ghi nhận một thành phần hồ sơ của quy trình. */
export const dossierEntrySchema = z.object({
  provided: z.boolean(),
  issuedDate: isoDate.nullish().transform((v) => v ?? null),
  note: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => v || null),
});
export type DossierEntryInput = z.infer<typeof dossierEntrySchema>;

export const DOSSIER_STATE_LABELS = {
  OK: 'Đã có',
  EXPIRING: 'Sắp hết hiệu lực',
  EXPIRED: 'Hết hiệu lực',
  NO_DATE: 'Chưa ghi ngày lập',
  MISSING: 'Còn thiếu',
  OPTIONAL: 'Không bắt buộc',
} as const;
export type DossierState = keyof typeof DOSSIER_STATE_LABELS;
/** Các tình trạng cần xử lý. */
export const DOSSIER_PROBLEMS: readonly DossierState[] = ['MISSING', 'EXPIRED', 'NO_DATE'];

/** Còn từ bấy nhiêu ngày trở xuống thì báo sắp hết hiệu lực. */
export const DOSSIER_EXPIRING_DAYS = 30;

export interface DossierItemDto {
  itemId: number;
  name: string;
  description: string | null;
  validityMonths: number | null;
  provided: boolean;
  issuedDate: string | null;
  /** Ngày cuối cùng còn hiệu lực; null khi không quy định hoặc chưa ghi ngày lập. */
  validUntil: string | null;
  note: string | null;
  state: DossierState;
}

/** Cộng số tháng; ngày không có trong tháng đích thì lấy ngày cuối tháng. */
export function addMonthsToIsoDate(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * Tình trạng một thành phần tại thời điểm xem xét: hôm nay khi hồ sơ đang mở, ngày quyết định khi
 * đã xong. Đúng số tháng quy định vẫn còn hiệu lực ("không quá 06 tháng").
 */
export function evaluateDossierItem(input: {
  provided: boolean;
  issuedDate: string | null;
  validityMonths: number | null;
  optional: boolean;
  reviewDate: string;
}): { state: DossierState; validUntil: string | null } {
  if (!input.provided) return { state: input.optional ? 'OPTIONAL' : 'MISSING', validUntil: null };
  if (input.validityMonths === null) return { state: 'OK', validUntil: null };
  if (!input.issuedDate) return { state: 'NO_DATE', validUntil: null };
  const validUntil = addMonthsToIsoDate(input.issuedDate, input.validityMonths);
  const left = Math.round((Date.parse(validUntil) - Date.parse(input.reviewDate)) / 86_400_000);
  if (left < 0) return { state: 'EXPIRED', validUntil };
  return { state: left <= DOSSIER_EXPIRING_DAYS ? 'EXPIRING' : 'OK', validUntil };
}
