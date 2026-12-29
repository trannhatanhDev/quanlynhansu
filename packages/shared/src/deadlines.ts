/**
 * Quy tắc thời hạn và mức cảnh báo (CLAUDE.md mục 4.4, 4.5 B). Hàm thuần, mọi con số lấy từ cấu hình.
 * Phải đối chiếu văn bản gốc trước khi dùng thật.
 */
export const ALERT_LEVEL_LABELS = {
  PREPARE: 'Chuẩn bị',
  NOTIFY: 'Sắp đến hạn thông báo',
  URGENT: 'Khẩn',
  // Quá ngày hết nhiệm kỳ mà chưa có quyết định mới (mục 4.1).
  OVERDUE: 'Tiếp tục thực hiện nhiệm vụ',
} as const;
export type AlertLevel = keyof typeof ALERT_LEVEL_LABELS;

export const ALERT_FLAG_LABELS = {
  NOTICE_LATE: 'Trễ hạn thông báo',
  DECISION_LATE: 'Quyết định trễ hạn',
  RETIREMENT_CLOSE: 'Thuộc diện kéo dài',
} as const;
export type AlertFlag = keyof typeof ALERT_FLAG_LABELS;

export interface AlertLevelsDays {
  prepare: number;
  notify: number;
  urgent: number;
}

/** Mức khẩn không được nhỏ hơn 90 ngày; các mức xếp giảm dần. */
export const MIN_URGENT_DAYS = 90;
export function validLevels(levels: AlertLevelsDays): boolean {
  return (
    levels.urgent >= MIN_URGENT_DAYS &&
    levels.notify >= levels.urgent &&
    levels.prepare >= levels.notify
  );
}

export const daysBetweenIso = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const shift = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** Mức cảnh báo theo số ngày còn lại; null khi còn xa. */
export function alertLevel(daysLeft: number, levels: AlertLevelsDays): AlertLevel | null {
  if (daysLeft < 0) return 'OVERDUE';
  if (daysLeft <= levels.urgent) return 'URGENT';
  if (daysLeft <= levels.notify) return 'NOTIFY';
  if (daysLeft <= levels.prepare) return 'PREPARE';
  return null;
}

/** Khoảng ngày hết nhiệm kỳ ứng với một mức cảnh báo; khớp với `alertLevel`. */
export function alertLevelRange(
  level: AlertLevel,
  levels: AlertLevelsDays,
  today: string,
): { from: string | null; to: string } {
  const range = (min: number, max: number) => ({ from: shift(today, min), to: shift(today, max) });
  switch (level) {
    case 'OVERDUE':
      return { from: null, to: shift(today, -1) };
    case 'URGENT':
      return range(0, levels.urgent);
    case 'NOTIFY':
      return range(levels.urgent + 1, levels.notify);
    case 'PREPARE':
      return range(levels.notify + 1, levels.prepare);
  }
}

export const isWorkingDay = (iso: string, holidays: readonly string[] = []) => {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6 && !holidays.includes(iso);
};

/** Lùi `count` ngày làm việc (bỏ thứ Bảy, Chủ nhật và ngày nghỉ trong cấu hình). */
export function subtractWorkingDays(iso: string, count: number, holidays: readonly string[] = []) {
  let date = iso;
  let left = count;
  while (left > 0) {
    date = shift(date, -1);
    if (isWorkingDay(date, holidays)) left--;
  }
  return date;
}

export interface DeadlineInput {
  today: string;
  endDate: string;
  /** Bước 1 đã phát hành (hoặc xong) chưa. */
  noticeIssued: boolean;
  /** Quyết định (bước 8) đã hoàn thành chưa. */
  decided: boolean;
  /** Hạn bước 1: số ngày trước hết nhiệm kỳ. */
  notifyDueDays: number;
  /** Quyết định ban hành trước ngày hết hạn tối thiểu bấy nhiêu ngày làm việc. */
  decisionWorkingDays: number;
  holidays?: readonly string[];
  levels: AlertLevelsDays;
}

export interface DeadlineResult {
  daysLeft: number;
  level: AlertLevel | null;
  flags: AlertFlag[];
}

export function evaluateDeadline(input: DeadlineInput): DeadlineResult {
  const daysLeft = daysBetweenIso(input.today, input.endDate);
  const flags: AlertFlag[] = [];
  const level = input.decided ? null : alertLevel(daysLeft, input.levels);
  if (!input.decided) {
    if (!input.noticeIssued && input.today > shift(input.endDate, -input.notifyDueDays)) {
      flags.push('NOTICE_LATE');
    }
    const decisionDeadline = subtractWorkingDays(
      input.endDate,
      input.decisionWorkingDays,
      input.holidays,
    );
    if (daysLeft >= 0 && input.today > decisionDeadline) flags.push('DECISION_LATE');
  }
  return { daysLeft, level, flags };
}

/** Nhóm tuổi dùng cho thống kê. */
export const AGE_GROUPS = [
  { key: 'u40', label: 'Dưới 40', min: 0, max: 39 },
  { key: '40-49', label: '40–49', min: 40, max: 49 },
  { key: '50-54', label: '50–54', min: 50, max: 54 },
  { key: '55-59', label: '55–59', min: 55, max: 59 },
  { key: '60+', label: 'Từ 60', min: 60, max: 200 },
] as const;

export function ageOn(dob: string, today: string): number {
  const [by, bm, bd] = dob.split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

export const ageGroupLabel = (age: number) =>
  AGE_GROUPS.find((g) => age >= g.min && age <= g.max)?.label ?? 'Chưa rõ';

// ---------------------------------------------------------------------------
// DTO của dashboard
// ---------------------------------------------------------------------------

export interface AlertRow {
  appointmentId: number;
  personId: number;
  fullName: string;
  positionName: string;
  unitName: string;
  endDate: string;
  daysLeft: number;
  level: AlertLevel | null;
  flags: AlertFlag[];
  caseStatus: string | null;
  currentStep: number | null;
  statusLabel: string;
  /** Chưa có quy trình, không bị chặn và thuộc phạm vi được sửa của người xem. */
  canOpen: boolean;
}

export interface CountItem {
  label: string;
  count: number;
}

export interface DashboardOverview {
  cards: {
    total: number;
    expiring: number;
    overdue: number;
    inProgress: number;
    reappointedThisYear: number;
    retirementClose: number;
    /** Hồ sơ bổ nhiệm mới đang xử lý. */
    newInProgress: number;
    /** Hồ sơ bổ nhiệm mới đã hoàn thành trong năm. */
    newThisYear: number;
  };
  /** Thành phần hồ sơ (Điều 34) của các quy trình đang xử lý; null khi không được xem quy trình. */
  dossier: DossierSummary | null;
  byUnit: CountItem[];
  byPosition: CountItem[];
  byGender: CountItem[];
  byAge: CountItem[];
  byQualification: CountItem[];
  /** Số hồ sơ đang xử lý theo bước 1–8. */
  bySteps: CountItem[];
  /** Số hồ sơ bổ nhiệm mới đang xử lý theo bước 1–7. */
  byNewSteps: CountItem[];
  /** Số lần hết nhiệm kỳ theo tháng (12 tháng tới), theo quý. */
  byMonth: CountItem[];
  byQuarter: CountItem[];
  /** Xu hướng số lần hết nhiệm kỳ theo tháng: 12 tháng trước đến 24 tháng sau. */
  trend: TrendPoint[];
}

/** Số quy trình có ít nhất một thành phần ở mỗi tình trạng. */
export interface DossierSummary {
  /** Quy trình đang xử lý. */
  cases: number;
  /** Còn thiếu hoặc chưa ghi ngày lập. */
  missing: number;
  expired: number;
  expiring: number;
}

/** Danh sách mở ra khi bấm vào một số liệu của dashboard. */
export const DASHBOARD_LISTS = {
  holding: 'Người giữ chức vụ',
  unit: 'Theo đơn vị',
  position: 'Theo chức vụ',
  gender: 'Theo giới tính',
  age: 'Theo độ tuổi',
  qualification: 'Theo trình độ',
  month: 'Hết nhiệm kỳ theo tháng',
  quarter: 'Hết nhiệm kỳ theo quý',
  step: 'Đang bổ nhiệm lại theo bước',
  reappointed: 'Đã bổ nhiệm lại trong năm',
  newInProgress: 'Đang bổ nhiệm mới',
  newStep: 'Đang bổ nhiệm mới theo bước',
  newCompleted: 'Đã bổ nhiệm mới trong năm',
  dossierMissing: 'Hồ sơ còn thiếu thành phần hoặc chưa ghi ngày lập',
  dossierExpired: 'Hồ sơ có giấy tờ hết hiệu lực',
  dossierExpiring: 'Hồ sơ có giấy tờ sắp hết hiệu lực',
} as const;
export type DashboardListKind = keyof typeof DASHBOARD_LISTS;

export interface DashboardListRow {
  key: string;
  personId: number;
  fullName: string;
  positionName: string;
  unitName: string;
  /** null: hồ sơ bổ nhiệm mới chưa có nhiệm kỳ. */
  endDate: string | null;
  detail: string;
  /** Quy trình để mở xem, nếu có. */
  process: { type: 'REAPPOINT' | 'NEW'; appointmentId: number } | null;
}

export interface TrendPoint {
  /** MM/YYYY */
  label: string;
  /** Số lần bổ nhiệm hết nhiệm kỳ trong tháng. */
  total: number;
  /** Trong đó đã kết thúc (đã bổ nhiệm lại hoặc thôi giữ chức vụ). */
  ended: number;
  /** Tháng hiện tại. */
  current: boolean;
}

// ---------------------------------------------------------------------------
// Timeline cá nhân
// ---------------------------------------------------------------------------

export interface TimelineItem {
  appointmentId: number;
  positionName: string;
  unitName: string;
  startDate: string;
  /** Ngày thôi giữ: lần đã kết thúc có quyết định sau thì là ngày bắt đầu của lần sau. */
  endDate: string;
  /** Ngày hết nhiệm kỳ theo quyết định, chỉ có khi kết thúc sớm hơn ngày này. */
  termEndDate: string | null;
  /** Đang giữ hoặc đã kết thúc. */
  status: 'ACTIVE' | 'ENDED';
  statusLabel: string;
  concurrent: boolean;
  decisionNo: string;
  decisionSymbol: string | null;
  decisionDate: string;
  termLabel: string | null;
  /** Quy trình bổ nhiệm lại đang mở của lần bổ nhiệm này. */
  caseStatus: string | null;
  currentStep: number | null;
  files: { id: number; originalName: string }[];
}

export interface TimelineGap {
  from: string;
  to: string;
  days: number;
}

/**
 * Ngày thôi giữ thực tế: lần đã kết thúc mà cùng chức vụ, đơn vị có quyết định mới trước ngày hết
 * nhiệm kỳ thì thôi giữ từ ngày bắt đầu của lần sau. Chỉ để hiển thị, không đổi ngày đã lưu.
 */
export function actualEndDate<
  T extends {
    positionId: number;
    unitId: number;
    status: string;
    startDate: string;
    endDate: string;
  },
>(item: T, all: readonly T[]): string {
  if (item.status !== 'ENDED') return item.endDate;
  return all
    .filter(
      (o) =>
        o.positionId === item.positionId &&
        o.unitId === item.unitId &&
        o.startDate > item.startDate,
    )
    .reduce((end, o) => (o.startDate < end ? o.startDate : end), item.endDate);
}

/**
 * Khoảng trống: giai đoạn giữa hai lần giữ chức vụ không kiêm nhiệm không nối tiếp nhau.
 * Chức vụ kiêm nhiệm không làm đầy khoảng trống của chức vụ chính.
 */
export function timelineGaps(
  items: readonly { startDate: string; endDate: string; concurrent: boolean }[],
): TimelineGap[] {
  const main = items
    .filter((i) => !i.concurrent)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const gaps: TimelineGap[] = [];
  let covered = '';
  for (const item of main) {
    if (covered && item.startDate > shift(covered, 1)) {
      gaps.push({
        from: shift(covered, 1),
        to: shift(item.startDate, -1),
        days: daysBetweenIso(covered, item.startDate) - 1,
      });
    }
    if (item.endDate > covered) covered = item.endDate;
  }
  return gaps;
}

// ---------------------------------------------------------------------------
// Cấu hình cảnh báo (Quản trị → Cấu hình)
// ---------------------------------------------------------------------------

import { z } from 'zod';
import { isValidIsoDate } from './dates.js';
import { retirementRoadmapSchema } from './retirement.js';

const days = z.number({ error: 'Bắt buộc nhập' }).int().min(0).max(1000);
export const alertSettingsSchema = z
  .object({
    levels: z.object({ prepare: days, notify: days, urgent: days }),
    notifyDueDays: days,
    decisionWorkingDays: z.number().int().min(0).max(30),
    holidays: z.array(z.string().refine(isValidIsoDate, 'Ngày nghỉ không hợp lệ')).max(200),
    /** Số người kế cận tối thiểu cho mỗi chức vụ (cảnh báo khi thiếu). */
    minSuccessors: z.number().int().min(0).max(20).default(1),
    /** Bổ nhiệm mới: số tháng tối thiểu đến tuổi nghỉ hưu (cảnh báo). */
    newMinMonths: z.number().int().min(0).max(240).default(60),
    /** Bổ nhiệm lại: số tháng tối thiểu đến ngày nghỉ hưu, khoá là số năm nhiệm kỳ (1–10). */
    minMonthsByTerm: z
      .record(
        z.string().regex(/^([1-9]|10)$/, 'Nhiệm kỳ từ 1 đến 10 năm'),
        z.number().int().min(0).max(240),
      )
      .optional(),
    /** Số năm nhiệm kỳ điền sẵn trên các biểu mẫu và khi nhập Excel bỏ trống. */
    defaultTermYears: z.number().int().min(1).max(10).optional(),
    /** Lộ trình tuổi nghỉ hưu, chỉ dùng để gợi ý ngày nghỉ hưu. */
    retirementRoadmap: retirementRoadmapSchema.optional(),
  })
  .refine((v) => validLevels(v.levels), {
    path: ['levels'],
    message: 'Mức khẩn không nhỏ hơn 90 ngày; các mức phải giảm dần (chuẩn bị ≥ thông báo ≥ khẩn)',
  });
export type AlertSettings = z.infer<typeof alertSettingsSchema>;
