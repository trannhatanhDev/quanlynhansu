/** Quy hoạch chức vụ (CLAUDE.md mục 4.5 D). */
import { z } from 'zod';
import { isValidIsoDate } from './dates.js';

const isoDate = z.string({ error: 'Bắt buộc nhập' }).refine(isValidIsoDate, 'Ngày không hợp lệ');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Tối đa ${max} ký tự`)
    .nullish()
    .transform((v) => v || null);

export const PLANNING_STATUS_LABELS = {
  PLANNED: 'Đang quy hoạch',
  ADDED: 'Bổ sung quy hoạch',
  REMOVED: 'Đưa ra khỏi quy hoạch',
  APPOINTED: 'Đã bổ nhiệm',
} as const;
export type PlanningStatusCode = keyof typeof PLANNING_STATUS_LABELS;

export const planningTermSchema = z
  .object({
    name: z.string({ error: 'Bắt buộc nhập' }).trim().min(1, 'Bắt buộc nhập').max(64),
    fromYear: z.number({ error: 'Bắt buộc nhập' }).int().min(2000).max(2100),
    toYear: z.number({ error: 'Bắt buộc nhập' }).int().min(2000).max(2100),
    active: z.boolean().default(true),
  })
  .refine((v) => v.toYear >= v.fromYear, { path: ['toYear'], message: 'Đến năm phải sau từ năm' });
export type PlanningTermInput = z.infer<typeof planningTermSchema>;

export interface PlanningTermDto {
  id: number;
  name: string;
  fromYear: number;
  toYear: number;
  active: boolean;
}

/** Thông tin quy hoạch nhập kèm khi thêm hồ sơ hoặc thêm riêng cho một người. */
export const planningSchema = z.object({
  positionId: z.number({ error: 'Bắt buộc chọn' }).int().positive(),
  unitId: z.number({ error: 'Bắt buộc chọn' }).int().positive(),
  termId: z.number({ error: 'Bắt buộc chọn' }).int().positive(),
  decisionNo: optionalText(64),
  decisionSymbol: optionalText(64),
  decisionDate: isoDate.nullish().transform((v) => v ?? null),
});
export type PlanningInput = z.infer<typeof planningSchema>;

/** Sửa quy hoạch: thêm trạng thái (đang quy hoạch, bổ sung, đưa ra khỏi quy hoạch, đã bổ nhiệm). */
export const planningUpdateSchema = planningSchema.extend({
  status: z.enum(
    Object.keys(PLANNING_STATUS_LABELS) as [PlanningStatusCode, ...PlanningStatusCode[]],
  ),
});
export type PlanningUpdateInput = z.infer<typeof planningUpdateSchema>;

export interface PlanningDto {
  id: number;
  positionId: number;
  positionName: string;
  unitId: number;
  unitName: string;
  termId: number;
  termName: string;
  decisionNo: string | null;
  decisionSymbol: string | null;
  decisionDate: string | null;
  status: PlanningStatusCode;
}

// ---------------------------------------------------------------------------
// Quản lý quy hoạch theo nhiệm kỳ (P6b)
// ---------------------------------------------------------------------------

/** Số người kế cận tối thiểu mặc định của một chức vụ (cấu hình được). */
export const DEFAULT_MIN_SUCCESSORS = 1;

/** Trạng thái được tính là người kế cận còn hiệu lực. */
export const ACTIVE_PLANNING_STATUSES: readonly PlanningStatusCode[] = ['PLANNED', 'ADDED'];

/**
 * Chức vụ chưa có người kế cận: đang có người giữ nhưng số người đang quy hoạch hoặc bổ sung
 * quy hoạch (trong nhiệm kỳ quy hoạch đang xem) ít hơn mức tối thiểu.
 */
export function lacksSuccessor(
  holders: number,
  /** Số quy hoạch ở trạng thái ACTIVE_PLANNING_STATUSES. */
  successors: number,
  min: number = DEFAULT_MIN_SUCCESSORS,
): boolean {
  return holders > 0 && successors < min;
}

/** Nhiệm kỳ mặc định khi xem: nhiệm kỳ đang dùng chứa năm hiện tại, nếu không có thì nhiệm kỳ mới nhất. */
export function defaultTermId(
  terms: readonly { id: number; fromYear: number; toYear: number; active: boolean }[],
  year: number,
): number | null {
  const usable = terms.filter((t) => t.active);
  const current = usable.find((t) => t.fromYear <= year && year <= t.toYear);
  if (current) return current.id;
  return [...usable].sort((a, b) => b.fromYear - a.fromYear)[0]?.id ?? null;
}

export interface PlanningRowDto extends PlanningDto {
  personId: number;
  fullName: string;
  fileCount: number;
  /** Người này đang giữ đúng chức vụ, đơn vị đó: gợi ý chuyển sang "Đã bổ nhiệm". */
  appointedMatch: boolean;
}

export interface PlanningPositionRow {
  positionId: number;
  positionName: string;
  unitId: number;
  unitName: string;
  holders: { personId: number; fullName: string; endDate: string }[];
  successors: {
    planningId: number;
    personId: number;
    fullName: string;
    status: PlanningStatusCode;
    decisionNo: string | null;
    decisionSymbol: string | null;
    decisionDate: string | null;
  }[];
  /** Số người kế cận người xem không được xem hồ sơ (công tác ngoài phạm vi): chỉ đếm, không nêu tên. */
  hiddenSuccessors: number;
  /** Chưa có người kế cận; tính trên toàn trường, không phụ thuộc phạm vi của người xem. */
  gap: boolean;
}

export interface PlanningSummary {
  termId: number | null;
  total: number;
  byStatus: { status: PlanningStatusCode; count: number }[];
  /** Số chức vụ đang có người giữ nhưng thiếu người kế cận. */
  gaps: number;
  positions: number;
  minSuccessors: number;
}

export interface PlanningImportRow {
  row: number;
  nationalId: string;
  action: 'CREATE' | 'ERROR';
  messages: string[];
}
export interface PlanningImportResult {
  committed: boolean;
  created: number;
  failed: number;
  rows: PlanningImportRow[];
}
