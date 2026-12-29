/** Quy trình bổ nhiệm lại 8 bước (CLAUDE.md mục 4.2). */
import { z } from 'zod';
import { addYearsToIsoDate, formatVietnameseDate } from './dates.js';
import { ALERT_LEVEL_LABELS, type AlertLevel } from './deadlines.js';
import type { DossierItemDto } from './dossier.js';
import { isoDate } from './schemas.js';

export interface StepDefinition {
  no: number;
  name: string;
  /** Văn bản đầu vào cần ghi số, ngày; null = bước không có văn bản đến. */
  input: string | null;
  /** Đầu vào có kết quả đồng ý / không đồng ý của cấp trên. */
  hasResult: boolean;
  /** Căn cứ để người xử lý tự đối chiếu trước khi tick. */
  basis: string;
  /** Ký hiệu văn bản đến điền sẵn (khóa mờ, bấm biểu tượng sửa để đổi). */
  defaultSymbol?: string;
  /** Tên mục phát hành thay cho mặc định "Ban hành văn bản" (hiện chưa bước nào dùng riêng). */
  outputTitle?: string;
  /** Ký hiệu văn bản phát hành điền sẵn (khóa mờ, bấm biểu tượng sửa để đổi). */
  defaultOutputSymbol?: string;
  /** Ký hiệu văn bản điền sẵn vào form tạo văn bản của bước (chuyên viên vẫn sửa được). */
  defaultFormSymbol?: string;
}

const step = (
  no: number,
  name: string,
  input: string | null,
  basis: string,
  hasResult = false,
): StepDefinition => ({ no, name, input, basis, hasResult });

export const REAPPOINT_STEPS: readonly StepDefinition[] = [
  { ...step(1, 'Thông báo', null, 'Đã phát hành'), defaultFormSymbol: 'ĐHSPKT-TCHC' },
  step(2, 'Xin chủ trương Đảng ủy Trường', 'Tờ trình phản hồi của đơn vị', 'Đã trình'),
  step(3, 'Xin chủ trương ĐHĐN', 'Biên bản họp Đảng ủy', 'Đảng ủy đồng ý', true),
  {
    ...step(4, 'Kế hoạch', 'Công văn phản hồi của ĐHĐN', 'ĐHĐN đồng ý', true),
    defaultSymbol: 'ĐHĐN-TCCB',
    defaultOutputSymbol: 'KH-ĐHSPKT',
  },
  step(5, 'Hội nghị, kiểm phiếu', 'Báo cáo tự đánh giá', 'Đủ kết quả các hội nghị'),
  step(6, 'Xin ý kiến Đảng ủy Trường', null, 'Có ý kiến đồng ý (upload)'),
  step(7, 'Đề nghị ĐHĐN phê duyệt', 'Ý kiến Đảng ủy', 'Đã trình', true),
  {
    ...step(8, 'Quyết định', 'Công văn phản hồi của ĐHĐN', 'Đã ban hành', true),
    defaultSymbol: 'ĐHĐN-TCCB',
  },
];

/** REAPPOINT: bổ nhiệm lại; NEW: bổ nhiệm mới. */
export type CaseTypeCode = 'REAPPOINT' | 'NEW';
/**
 * Bổ nhiệm mới dùng các bước 2–8 của bổ nhiệm lại (không có bước Thông báo).
 * Số bước lưu trong CSDL giữ nguyên, chỉ đổi số hiển thị thành 1–7.
 */
export const stepOffset = (type: CaseTypeCode) => (type === 'NEW' ? 1 : 0);
export const stepsOf = (type: CaseTypeCode) => REAPPOINT_STEPS.slice(stepOffset(type));
export const displayStepNo = (type: CaseTypeCode, stepNo: number) => stepNo - stepOffset(type);

/** Bước đã xây dựng. */
export const LAST_AVAILABLE_STEP = 8;

/** Bước ban hành quyết định: hoàn thành thì tạo lần bổ nhiệm mới. */
export const DECISION_STEP = 8;

export const STEP_STATUS_LABELS = {
  NOT_STARTED: 'Chưa làm',
  DRAFTING: 'Đang soạn',
  ISSUED: 'Đã phát hành',
  COMPLETED: 'Hoàn thành',
} as const;
export type StepStatusCode = keyof typeof STEP_STATUS_LABELS;

export const CASE_STATUS_LABELS = {
  IN_PROGRESS: 'Đang xử lý',
  SUSPENDED: 'Tạm dừng',
  TERMINATED: 'Đã kết thúc',
  COMPLETED: 'Hoàn thành',
} as const;
export type CaseStatusCode = keyof typeof CASE_STATUS_LABELS;

export const SUSPENSION_REASON_LABELS = {
  STUDY_ABROAD: 'Đi học, công tác ở nước ngoài từ 3 tháng',
  INPATIENT: 'Điều trị nội trú từ 3 tháng',
  MATERNITY: 'Nghỉ thai sản',
  INVESTIGATION: 'Đang bị điều tra, thanh tra',
  OTHER: 'Lý do khác',
} as const;
export type SuspensionReasonCode = keyof typeof SUSPENSION_REASON_LABELS;

/** Các mục con trong một bước, chuyên viên tick Hoàn thành hoặc Bỏ qua từng mục. */
export const STEP_PART_LABELS = {
  INPUT: 'Văn bản đầu vào',
  DRAFT: 'Soạn văn bản của bước',
  OUTPUT: 'Ban hành văn bản',
  EVIDENCE: 'Minh chứng',
} as const;
export type StepPartCode = keyof typeof STEP_PART_LABELS;
export const STEP_PART_CODES = Object.keys(STEP_PART_LABELS) as [StepPartCode, ...StepPartCode[]];

export const STEP_PART_STATES = ['DONE', 'SKIPPED'] as const;
export type StepPartState = (typeof STEP_PART_STATES)[number];
export const STEP_PART_STATE_LABELS: Record<StepPartState, string> = {
  DONE: 'Hoàn thành',
  SKIPPED: 'Bỏ qua, không xử lý',
};

/** state null = bỏ tick (đưa mục về chưa xử lý). Bỏ qua bắt buộc ghi lý do. */
export const stepPartSchema = z
  .object({
    state: z.enum(STEP_PART_STATES).nullable(),
    note: z.string().trim().max(2000).default(''),
  })
  .refine((v) => v.state !== 'SKIPPED' || v.note.length > 0, {
    path: ['note'],
    message: 'Bắt buộc ghi lý do bỏ qua',
  });
export type StepPartInput = z.infer<typeof stepPartSchema>;

export interface StepPartDto {
  state: StepPartState;
  note: string | null;
  by: string | null;
  at: string;
}

export const STEP_RESULTS = ['AGREE', 'DISAGREE'] as const;
export type StepResult = (typeof STEP_RESULTS)[number];

const reason = z.string({ error: 'Bắt buộc nhập' }).trim().min(1, 'Bắt buộc nhập').max(2000);
const number = z
  .string()
  .trim()
  .max(64, 'Tối đa 64 ký tự')
  .nullish()
  .transform((v) => v || null);

export const stepInputSchema = z.object({
  number,
  /** Ký hiệu văn bản đến, ví dụ "TTr-ĐHSP". */
  symbol: number,
  date: isoDate.nullish().transform((v) => v ?? null),
  result: z
    .enum(STEP_RESULTS)
    .nullish()
    .transform((v) => v ?? null),
});
export const stepOutputSchema = z.object({
  number: z.string({ error: 'Bắt buộc nhập' }).trim().min(1, 'Bắt buộc nhập').max(64),
  date: isoDate,
  symbol: number,
});
/** Nhiệm kỳ mới ghi ở bước 8; ngày bắt đầu lấy theo ngày quyết định. */
export const newTermSchema = z.object({
  termYears: z
    .number({ error: 'Bắt buộc nhập' })
    .int()
    .min(1, 'Từ 1 đến 10 năm')
    .max(10, 'Từ 1 đến 10 năm'),
  endDate: isoDate,
  termLabel: z
    .string()
    .trim()
    .max(32, 'Tối đa 32 ký tự')
    .nullish()
    .transform((v) => v || null),
});
export type NewTermInput = z.infer<typeof newTermSchema>;

export const completeStepSchema = z.object({
  /** Bước 8: đã xem và xác nhận lần bổ nhiệm mới sẽ được tạo. */
  appointConfirm: z.boolean().default(false),
  /** Bổ nhiệm mới: các chức vụ đang giữ sẽ kết thúc. */
  endIds: z.array(z.number().int().positive()).default([]),
  /** Đã xem cảnh báo thiếu dữ liệu và vẫn xác nhận. */
  confirm: z.boolean().default(false),
  note: z.string().trim().max(2000).default(''),
});
/** "Hoàn thành hồ sơ": hoàn thành bước 8 trong một lần, nhập đủ quyết định và nhiệm kỳ mới. */
export const completeCaseSchema = stepOutputSchema.extend(newTermSchema.shape).extend({
  appointConfirm: z.boolean().default(false),
  endIds: z.array(z.number().int().positive()).default([]),
  note: z.string().trim().max(2000).default(''),
});
export type CompleteCaseInput = z.infer<typeof completeCaseSchema>;

/** Cảnh báo khi bước chưa có số, ngày phát hành. */
export const OUTPUT_MISSING_WARNING = 'Chưa ghi số và ngày văn bản đã phát hành.';

/**
 * Ngày quyết định dễ gõ nhầm năm mà nhiệm kỳ mới tính từ ngày này: ngày ở tương lai hoặc trước
 * ngày mở quy trình thì cảnh báo, người xử lý xác nhận và ghi lý do. Bổ nhiệm lại ký sau ngày hết
 * nhiệm kỳ cũ thì nhắc cách tính thời hạn theo khoản 4 Điều 35 Nghị định 259/2026/NĐ-CP.
 */
export function decisionDateWarnings(
  date: string,
  today: string,
  openedOn: string,
  previousEnd: string | null = null,
): string[] {
  const warnings: string[] = [];
  if (date > today) warnings.push('Ngày quyết định sau ngày hôm nay.');
  else if (date < openedOn) {
    warnings.push(`Ngày quyết định trước ngày mở quy trình (${formatVietnameseDate(openedOn)}).`);
  }
  if (previousEnd && date > previousEnd) {
    warnings.push(
      `Quyết định ký sau ngày hết nhiệm kỳ cũ (${formatVietnameseDate(previousEnd)}): theo khoản 4 Điều 35 Nghị định 259/2026/NĐ-CP, thời hạn tính từ ngày hết nhiệm kỳ cũ và phải ghi rõ trong quyết định.`,
    );
  }
  return warnings;
}

/**
 * Ngày hết nhiệm kỳ gợi ý: ngày quyết định cộng thời hạn, nhưng không quá ngày nghỉ hưu
 * (khoản 1 Điều 35 Nghị định 259/2026/NĐ-CP).
 */
export function suggestTermEnd(
  decisionDate: string,
  termYears: number,
  retirementDate: string | null,
): string {
  const end = addYearsToIsoDate(decisionDate, termYears);
  return retirementDate && retirementDate > decisionDate && retirementDate < end
    ? retirementDate
    : end;
}

export function newTermWarnings(endDate: string, retirementDate: string | null): string[] {
  return retirementDate && endDate > retirementDate
    ? [`Nhiệm kỳ mới kéo dài quá ngày nghỉ hưu (${formatVietnameseDate(retirementDate)}).`]
    : [];
}

export const reasonSchema = z.object({ reason });
export const stopCaseSchema = z.object({ mode: z.enum(['SUSPEND', 'TERMINATE']), reason });
export const openCaseSchema = z.object({ note: z.string().trim().max(2000).default('') });
const id = z.number({ error: 'Bắt buộc chọn' }).int().positive();
export const newCaseTargetSchema = z.object({ personId: id, positionId: id, unitId: id });
export const openNewCaseSchema = newCaseTargetSchema.extend({
  note: z.string().trim().max(2000).default(''),
});
export type NewCaseTarget = z.infer<typeof newCaseTargetSchema>;
export const newCaseQuerySchema = z.object({
  q: z.string().trim().max(191).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type NewCaseQuery = z.infer<typeof newCaseQuerySchema>;

export interface NewCaseRow {
  caseId: number;
  appointmentId: number;
  fullName: string;
  positionName: string;
  unitName: string;
  caseStatus: CaseStatusCode;
  currentStep: number;
  currentStepStatus: StepStatusCode | null;
  createdAt: string;
}

export const suspensionSchema = z
  .object({
    reasonType: z.enum(
      Object.keys(SUSPENSION_REASON_LABELS) as [SuspensionReasonCode, ...SuspensionReasonCode[]],
    ),
    reason,
    fromDate: isoDate,
    toDate: isoDate.nullish().transform((v) => v ?? null),
  })
  .refine((v) => !v.toDate || v.toDate >= v.fromDate, {
    path: ['toDate'],
    message: 'Đến ngày phải sau từ ngày',
  });

export const reappointmentQuerySchema = z.object({
  q: z.string().trim().max(191).optional(),
  unitId: z.coerce.number().int().positive().optional(),
  positionId: z.coerce.number().int().positive().optional(),
  /** Mức cảnh báo theo số ngày còn lại của nhiệm kỳ. */
  level: z.enum(Object.keys(ALERT_LEVEL_LABELS) as [AlertLevel, ...AlertLevel[]]).optional(),
  /** Năm hết nhiệm kỳ. */
  year: z.coerce.number().int().min(1900).max(2200).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ReappointmentQuery = z.infer<typeof reappointmentQuerySchema>;
export type SuspensionInput = z.infer<typeof suspensionSchema>;

export const OPEN_BLOCK_LABELS = {
  SUSPENDED: 'Đang tạm hoãn',
  RETIREMENT_REACHED: 'Đã đến tuổi nghỉ hưu',
  RETIREMENT_CLOSE: 'Thuộc diện kéo dài',
} as const;
/** Lý do không mở được quy trình bổ nhiệm lại. */
export interface OpenBlock {
  code: keyof typeof OPEN_BLOCK_LABELS;
  text: string;
}

export interface ReappointmentRow {
  appointmentId: number;
  personId: number;
  fullName: string;
  positionName: string;
  unitName: string;
  endDate: string;
  daysLeft: number;
  /** null khi còn xa ngày hết nhiệm kỳ. */
  level: AlertLevel | null;
  caseStatus: CaseStatusCode | null;
  currentStep: number | null;
  /** Tình trạng của bước hiện tại; null khi chưa mở quy trình. */
  currentStepStatus: StepStatusCode | null;
  currentStepNeedsReview: boolean;
  /** Đơn vị của người này nằm trong phạm vi người xem được xử lý. */
  inEditScope: boolean;
  /** Quy trình đã tạo lần bổ nhiệm này còn bước chưa tick hoặc thiếu minh chứng. */
  previousIncomplete: boolean;
  /** Rỗng khi mở được quy trình (có thể vẫn còn cảnh báo). */
  openBlocks: OpenBlock[];
}

export interface Eligibility {
  /** Lý do không được mở quy trình. */
  blockers: string[];
  /** Được mở nhưng phải xác nhận và ghi lý do. */
  warnings: string[];
}

export interface StepFileDto {
  id: number;
  originalName: string;
  size: number;
  uploadedBy: string | null;
  createdAt: string;
}

export interface CaseStepDto {
  stepNo: number;
  status: StepStatusCode;
  needsReview: boolean;
  note: string | null;
  doneBy: string | null;
  doneAt: string | null;
  input: {
    number: string | null;
    symbol: string | null;
    date: string | null;
    result: StepResult | null;
  };
  output: { number: string | null; symbol: string | null; date: string | null };
  /** Bản đã ký của văn bản đầu vào; null khi chưa tải lên. */
  inputFile: StepFileDto | null;
  files: StepFileDto[];
  /** Mục con đã tick Hoàn thành hoặc Bỏ qua; mục chưa tick không có trong danh sách. */
  parts: Partial<Record<StepPartCode, StepPartDto>>;
  /** Cảnh báo cần xác nhận khi tick Hoàn thành. */
  warnings: string[];
}

export interface NewTermDto {
  termYears: number;
  endDate: string;
  termLabel: string | null;
}

export interface CaseDto {
  type: CaseTypeCode;
  appointmentId: number;
  /** Nhiệm kỳ mới của bước 8; null khi chưa nhập. */
  newTerm: NewTermDto | null;
  /** Lần bổ nhiệm đã tạo khi hoàn thành bước 8. */
  resultAppointmentId: number | null;
  id: number;
  status: CaseStatusCode;
  currentStep: number;
  notifyDue: string | null;
  openNote: string | null;
  stopReason: string | null;
  createdAt: string;
  steps: CaseStepDto[];
  /** Thành phần hồ sơ theo Điều 34, kèm tình trạng tại thời điểm xem xét. */
  dossier: DossierItemDto[];
}

export interface SuspensionDto {
  id: number;
  reasonType: SuspensionReasonCode;
  reason: string;
  fromDate: string;
  toDate: string | null;
}

export interface HoldingDto {
  appointmentId: number;
  positionName: string;
  unitName: string;
  endDate: string;
}

export interface ReappointmentDetail {
  /** NEW: hồ sơ bổ nhiệm mới chưa có quyết định. */
  caseType: CaseTypeCode;
  /** Bổ nhiệm mới: các chức vụ người này đang giữ. */
  holdings: HoldingDto[];
  appointmentId: number;
  personId: number;
  fullName: string;
  positionName: string;
  unitName: string;
  startDate: string;
  endDate: string;
  daysLeft: number;
  retirementDate: string | null;
  inEditScope: boolean;
  /** Lần bổ nhiệm này đã kết thúc. */
  ended: boolean;
  /** Đã kết thúc: lần đang giữ cùng chức vụ, đơn vị của người này, nếu có. */
  successor: { appointmentId: number; endDate: string } | null;
  eligibility: Eligibility;
  suspensions: SuspensionDto[];
  /** Quy trình đang mở hoặc tạm dừng. */
  current: CaseDto | null;
  /** Quy trình đã đóng của người này ở cùng chức vụ (chỉ đọc). */
  previous: CaseDto[];
}
