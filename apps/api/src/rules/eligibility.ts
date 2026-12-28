/**
 * Quy tắc mở quy trình bổ nhiệm lại (CLAUDE.md mục 4.4). Hàm thuần.
 * Phải đối chiếu văn bản gốc trước khi dùng thật; mọi con số lấy từ cấu hình.
 */
import {
  SUSPENSION_REASON_LABELS,
  formatVietnameseDate,
  type Eligibility,
  type SuspensionReasonCode,
} from '@qlns/shared';

export function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

export interface EligibilityInput {
  today: string;
  endDate: string;
  termYears: number;
  retirementDate: string | null;
  /** Số tháng tối thiểu theo số năm nhiệm kỳ, ví dụ {"5": 24, "3": 18}. */
  minMonthsByTerm: Record<string, number>;
  suspensions: { reasonType: SuspensionReasonCode; fromDate: string; toDate: string | null }[];
}

export function checkEligibility(input: EligibilityInput): Eligibility {
  const blockers: string[] = [];
  const warnings: string[] = [];

  for (const s of input.suspensions) {
    if (s.fromDate <= input.today && (!s.toDate || s.toDate >= input.today)) {
      const until = s.toDate ? ` đến ${formatVietnameseDate(s.toDate)}` : '';
      blockers.push(
        `Đang tạm hoãn: ${SUSPENSION_REASON_LABELS[s.reasonType]}, từ ${formatVietnameseDate(s.fromDate)}${until}.`,
      );
    }
  }

  const minMonths = input.minMonthsByTerm[String(input.termYears)];
  if (!input.retirementDate) {
    warnings.push('Hồ sơ chưa có ngày nghỉ hưu nên không kiểm tra được diện kéo dài.');
  } else if (minMonths === undefined) {
    warnings.push(`Chưa cấu hình điều kiện tuổi nghỉ hưu cho nhiệm kỳ ${input.termYears} năm.`);
  } else if (input.retirementDate <= input.endDate) {
    blockers.push('Nhiệm kỳ hiện tại đã đến tuổi nghỉ hưu nên không thực hiện bổ nhiệm lại.');
  } else if (input.retirementDate < addMonths(input.endDate, minMonths)) {
    // Mốc tính là ngày hết nhiệm kỳ; đúng bằng số tháng tối thiểu vẫn được mở.
    blockers.push(
      `Từ ngày hết nhiệm kỳ đến ngày nghỉ hưu còn dưới ${minMonths} tháng: thuộc diện kéo dài thời gian giữ chức vụ.`,
    );
  }

  return { blockers, warnings };
}
