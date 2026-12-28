/** Máy trạng thái các bước bổ nhiệm lại (CLAUDE.md mục 4.2). Hàm thuần, không đụng CSDL. */
import {
  DECISION_STEP,
  LAST_AVAILABLE_STEP,
  OUTPUT_MISSING_WARNING,
  REAPPOINT_STEPS,
  decisionDateWarnings,
  newTermWarnings,
  type CaseStatusCode,
  type StepPartCode,
  type StepResult,
  type StepStatusCode,
} from '@qlns/shared';
import { AppError } from '../lib/app-error.js';

export interface StepState {
  stepNo: number;
  /** Bổ nhiệm mới: số hiển thị = stepNo - offset. */
  offset?: number;
  status: StepStatusCode;
  needsReview: boolean;
  evidenceCount: number;
  input: {
    number: string | null;
    symbol: string | null;
    date: string | null;
    result: StepResult | null;
  };
  output: { number: string | null; symbol: string | null; date: string | null };
  /** Các mục con đã được chuyên viên tick Bỏ qua: không tính vào cảnh báo thiếu dữ liệu. */
  skipped?: StepPartCode[];
  /** Chỉ có ở bước 8: các mốc để kiểm tra ngày quyết định và nhiệm kỳ mới. */
  dates?: {
    today: string;
    openedOn: string;
    /** Ngày hết nhiệm kỳ cũ; null với bổ nhiệm mới. */
    previousEnd: string | null;
    newEnd: string | null;
    retirement: string | null;
  };
  /** Chỉ có ở bước 5: tình trạng các hội nghị. */
  meetings?: MeetingCounts;
}

export interface MeetingCounts {
  total: number;
  /** Chưa có số liệu phiếu hoặc chưa xác nhận kết luận. */
  incomplete: number;
  /** Đã đủ kết quả nhưng tỷ lệ đồng ý đúng hoặc dưới 50%. */
  notAbove: number;
  /** Kết luận đã xác nhận khác với tỷ lệ tính từ số phiếu. */
  mismatch?: number;
}

const conflict = (code: string, message: string) => new AppError(409, code, message);

export const definitionOf = (stepNo: number) => {
  const definition = REAPPOINT_STEPS.find((s) => s.no === stepNo);
  if (!definition) throw new AppError(404, 'NOT_FOUND', 'Không có bước này.');
  return definition;
};

/** Bước đầu tiên chưa hoàn thành. */
export function currentStep(steps: StepState[]): number {
  const open = [...steps].sort((a, b) => a.stepNo - b.stepNo).find((s) => s.status !== 'COMPLETED');
  return open?.stepNo ?? REAPPOINT_STEPS.length;
}

function stepOf(steps: StepState[], stepNo: number): StepState {
  const step = steps.find((s) => s.stepNo === stepNo);
  if (!step) throw new AppError(404, 'NOT_FOUND', 'Không có bước này.');
  return step;
}

/** Hồ sơ đang xử lý, hoặc đã hoàn thành nhưng còn bổ sung; tạm dừng và đã kết thúc thì khoá. */
function assertCaseActive(caseStatus: CaseStatusCode) {
  if (caseStatus !== 'IN_PROGRESS' && caseStatus !== 'COMPLETED') {
    throw conflict('CASE_NOT_OPEN', 'Hồ sơ đang tạm dừng hoặc đã đóng.');
  }
}

/** Tải thêm minh chứng: mọi bước, kể cả bước đã hoàn thành. Các bước không cần làm theo thứ tự. */
export function assertAttachable(
  caseStatus: CaseStatusCode,
  steps: StepState[],
  stepNo: number,
): StepState {
  assertCaseActive(caseStatus);
  const step = stepOf(steps, stepNo);
  if (stepNo > LAST_AVAILABLE_STEP) {
    throw conflict('STEP_NOT_AVAILABLE', `Bước ${stepNo} chưa được xây dựng.`);
  }
  return step;
}

/** Nhập liệu, tạo văn bản, xoá file: bước chưa hoàn thành. */
export function assertEditable(
  caseStatus: CaseStatusCode,
  steps: StepState[],
  stepNo: number,
): StepState {
  const step = assertAttachable(caseStatus, steps, stepNo);
  if (step.status === 'COMPLETED') {
    throw conflict('STEP_COMPLETED', 'Bước đã hoàn thành, cần mở lại bước để sửa.');
  }
  return step;
}

/** Trạng thái sau khi nhập dữ liệu, tạo văn bản hoặc upload. */
export const afterActivity = (status: StepStatusCode): StepStatusCode =>
  status === 'NOT_STARTED' ? 'DRAFTING' : status;

/** Thiếu minh chứng, văn bản đầu vào, số liệu: vẫn tick được nhưng phải xác nhận, ghi lý do. */
export function completionWarnings(step: StepState, steps: StepState[] = []): string[] {
  const definition = definitionOf(step.stepNo);
  const warnings: string[] = [];
  if (step.stepNo === DECISION_STEP) {
    const pending = steps.filter((s) => s.stepNo < DECISION_STEP && s.status !== 'COMPLETED');
    if (pending.length) {
      warnings.push(
        `Các bước chưa hoàn thành: ${pending.map((s) => s.stepNo - (s.offset ?? 0)).join(', ')}.`,
      );
    }
  }
  const skipped = (part: StepPartCode) => step.skipped?.includes(part) === true;
  if (step.evidenceCount === 0 && !skipped('EVIDENCE')) warnings.push('Chưa có file minh chứng.');
  if (definition.input && !skipped('INPUT') && (!step.input.number || !step.input.date)) {
    warnings.push(`Chưa ghi đủ số và ngày của văn bản đầu vào "${definition.input}".`);
  }
  if (definition.hasResult && !skipped('INPUT') && !step.input.result) {
    warnings.push('Chưa ghi kết quả đồng ý hay không đồng ý.');
  }
  if (!skipped('OUTPUT') && (!step.output.number || !step.output.date)) {
    warnings.push(OUTPUT_MISSING_WARNING);
  }
  if (step.dates) {
    const { today, openedOn, previousEnd, newEnd, retirement } = step.dates;
    if (step.output.date) {
      warnings.push(...decisionDateWarnings(step.output.date, today, openedOn, previousEnd));
    }
    if (newEnd) warnings.push(...newTermWarnings(newEnd, retirement));
  }
  const meetings = step.meetings;
  if (step.stepNo === 5 && meetings) {
    if (meetings.total === 0) warnings.push('Chưa có hội nghị nào được ghi nhận.');
    if (meetings.incomplete > 0) {
      warnings.push(`Còn ${meetings.incomplete} hội nghị chưa đủ số liệu phiếu hoặc kết luận.`);
    }
    if (meetings.notAbove > 0) {
      warnings.push(`${meetings.notAbove} hội nghị có tỷ lệ đồng ý không vượt quá 50%.`);
    }
    if (meetings.mismatch) {
      warnings.push(`${meetings.mismatch} hội nghị có kết luận khác với tỷ lệ tính từ số phiếu.`);
    }
  }
  return warnings;
}

export function assertCanComplete(
  caseStatus: CaseStatusCode,
  steps: StepState[],
  stepNo: number,
  confirmation: { confirm: boolean; note: string },
): void {
  const step = assertEditable(caseStatus, steps, stepNo);
  // Quyết định không được ban hành khi có bước ghi cấp trên không đồng ý.
  const refused = stepNo === DECISION_STEP ? steps : [step];
  if (refused.some((s) => s.input.result === 'DISAGREE')) {
    throw conflict(
      'DISAGREED',
      'Cấp trên không đồng ý: không hoàn thành được bước. Đề nghị người có quyền dừng hồ sơ.',
    );
  }
  const warnings = completionWarnings(step, steps);
  if (warnings.length && (!confirmation.confirm || !confirmation.note)) {
    throw conflict('NEEDS_CONFIRMATION', `${warnings.join(' ')} Cần xác nhận và ghi lý do.`);
  }
}

export interface ReopenPlan {
  /** Trạng thái mới của bước được mở lại. */
  status: StepStatusCode;
  /** Các bước sau đã có dữ liệu: giữ nguyên, gắn cờ cần rà soát. */
  flag: number[];
}

export function planReopen(
  caseStatus: CaseStatusCode,
  steps: StepState[],
  stepNo: number,
): ReopenPlan {
  assertCaseActive(caseStatus);
  const step = stepOf(steps, stepNo);
  if (step.status !== 'COMPLETED') {
    throw conflict('NOT_COMPLETED', 'Bước chưa hoàn thành nên không cần mở lại.');
  }
  return {
    status: step.output.number && step.output.date ? 'ISSUED' : 'DRAFTING',
    // Quy trình đã hoàn thành chỉ đang bổ sung hồ sơ, không gắn cờ rà soát.
    flag:
      caseStatus === 'COMPLETED'
        ? []
        : steps.filter((s) => s.stepNo > stepNo && s.status !== 'NOT_STARTED').map((s) => s.stepNo),
  };
}
