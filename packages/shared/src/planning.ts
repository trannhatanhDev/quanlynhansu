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
