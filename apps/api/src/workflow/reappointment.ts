/** Máy trạng thái các bước bổ nhiệm lại (CLAUDE.md mục 4.2). Hàm thuần, không đụng CSDL. */
import {
  LAST_AVAILABLE_STEP,
  REAPPOINT_STEPS,
  type CaseStatusCode,
  type StepResult,
  type StepStatusCode,
} from '@qlns/shared';
import { AppError } from '../lib/app-error.js';

export interface StepState {
  stepNo: number;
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
  /** Chỉ có ở bước 5: tình trạng các hội nghị. */
  meetings?: MeetingCounts;
}

export interface MeetingCounts {
  total: number;
  /** Chưa có số liệu phiếu hoặc chưa xác nhận kết luận. */
  incomplete: number;
  /** Đã đủ kết quả nhưng tỷ lệ đồng ý đúng hoặc dưới 50%. */
  notAbove: number;
}

const conflict = (code: string, message: string) => new AppError(409, code, message);

export const definitionOf = (stepNo: number) => {
  const definition = REAPPOINT_STEPS.find((s) => s.no === stepNo);
  if (!definition) throw new AppError(404, 'NOT_FOUND', 'Không có bước này.');
  return definition;
};

export const isUnlocked = (steps: StepState[], stepNo: number) =>
  steps.filter((s) => s.stepNo < stepNo).every((s) => s.status === 'COMPLETED');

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

function assertCaseOpen(caseStatus: CaseStatusCode) {
  if (caseStatus !== 'IN_PROGRESS') {
    throw conflict('CASE_NOT_OPEN', 'Hồ sơ đang tạm dừng hoặc đã đóng.');
  }
}

/** Được nhập liệu, tạo văn bản, upload khi bước đã mở và chưa hoàn thành. */
export function assertEditable(
  caseStatus: CaseStatusCode,
  steps: StepState[],
  stepNo: number,
): StepState {
  assertCaseOpen(caseStatus);
  const step = stepOf(steps, stepNo);
  if (stepNo > LAST_AVAILABLE_STEP) {
    throw conflict('STEP_NOT_AVAILABLE', `Bước ${stepNo} chưa được xây dựng.`);
  }
  if (!isUnlocked(steps, stepNo)) {
    throw conflict('STEP_LOCKED', 'Phải hoàn thành các bước trước.');
  }
  if (step.status === 'COMPLETED') {
    throw conflict('STEP_COMPLETED', 'Bước đã hoàn thành, cần mở lại bước để sửa.');
  }
  return step;
}

/** Trạng thái sau khi nhập dữ liệu, tạo văn bản hoặc upload. */
export const afterActivity = (status: StepStatusCode): StepStatusCode =>
  status === 'NOT_STARTED' ? 'DRAFTING' : status;

/** Thiếu văn bản đầu vào hoặc số liệu: vẫn tick được nhưng phải xác nhận, ghi lý do. */
export function completionWarnings(step: StepState): string[] {
  const definition = definitionOf(step.stepNo);
  const warnings: string[] = [];
  if (definition.input && (!step.input.number || !step.input.date)) {
    warnings.push(`Chưa ghi đủ số và ngày của văn bản đầu vào "${definition.input}".`);
  }
  if (definition.hasResult && !step.input.result) {
    warnings.push('Chưa ghi kết quả đồng ý hay không đồng ý.');
  }
  if (!step.output.number || !step.output.date) {
    warnings.push('Chưa ghi số và ngày văn bản đã phát hành.');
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
  if (step.evidenceCount === 0) {
    throw conflict('NO_EVIDENCE', 'Phải có ít nhất một file minh chứng mới tick Hoàn thành được.');
  }
  if (step.input.result === 'DISAGREE') {
    throw conflict(
      'DISAGREED',
      'Cấp trên không đồng ý: không hoàn thành được bước. Đề nghị người có quyền dừng hồ sơ.',
    );
  }
  const warnings = completionWarnings(step);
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
  assertCaseOpen(caseStatus);
  const step = stepOf(steps, stepNo);
  if (step.status !== 'COMPLETED') {
    throw conflict('NOT_COMPLETED', 'Bước chưa hoàn thành nên không cần mở lại.');
  }
  return {
    status: step.output.number && step.output.date ? 'ISSUED' : 'DRAFTING',
    flag: steps.filter((s) => s.stepNo > stepNo && s.status !== 'NOT_STARTED').map((s) => s.stepNo),
  };
}
