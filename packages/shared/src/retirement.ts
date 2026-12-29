import { z } from 'zod';

/**
 * Tuổi nghỉ hưu trong điều kiện lao động bình thường theo lộ trình của Bộ luật Lao động 2019
 * (Nghị định 135/2020/NĐ-CP): nam đủ 60 tuổi 3 tháng năm 2021, mỗi năm tăng 3 tháng đến 62 tuổi năm 2028;
 * nữ đủ 55 tuổi 4 tháng năm 2021, mỗi năm tăng 4 tháng đến 60 tuổi năm 2035.
 * Chỉ là gợi ý ban đầu: các trường hợp đặc biệt (giáo sư, phó giáo sư, nghỉ hưu sớm hoặc muộn…) người dùng tự sửa.
 * Phải đối chiếu văn bản hiện hành trước khi dùng thật; các con số nằm trong cấu hình.
 */
export interface RetirementRule {
  /** Tuổi (tháng) áp dụng cho người đủ tuổi trước startYear. */
  legacyMonths: number;
  startYear: number;
  /** Tuổi (tháng) của năm startYear. */
  startMonths: number;
  /** Số tháng tăng thêm mỗi năm. */
  stepMonths: number;
  maxMonths: number;
}
export interface RetirementRoadmap {
  male: RetirementRule;
  female: RetirementRule;
}

export const DEFAULT_RETIREMENT_ROADMAP: RetirementRoadmap = {
  male: { legacyMonths: 720, startYear: 2021, startMonths: 723, stepMonths: 3, maxMonths: 744 },
  female: { legacyMonths: 660, startYear: 2021, startMonths: 664, stepMonths: 4, maxMonths: 720 },
};

const ageMonths = z
  .number({ error: 'Bắt buộc nhập' })
  .int()
  .min(480, 'Tuổi nghỉ hưu từ 40 đến 75')
  .max(900, 'Tuổi nghỉ hưu từ 40 đến 75');
const retirementRuleSchema = z
  .object({
    legacyMonths: ageMonths,
    startYear: z.number({ error: 'Bắt buộc nhập' }).int().min(2000).max(2100),
    startMonths: ageMonths,
    stepMonths: z.number({ error: 'Bắt buộc nhập' }).int().min(0).max(12),
    maxMonths: ageMonths,
  })
  .refine((v) => v.legacyMonths <= v.startMonths && v.startMonths <= v.maxMonths, {
    path: ['maxMonths'],
    message: 'Tuổi trước lộ trình ≤ tuổi năm bắt đầu ≤ tuổi tối đa',
  });
export const retirementRoadmapSchema = z.object({
  male: retirementRuleSchema,
  female: retirementRuleSchema,
});

const requiredMonths = (rule: RetirementRule, year: number) =>
  year < rule.startYear
    ? rule.legacyMonths
    : Math.min(rule.startMonths + rule.stepMonths * (year - rule.startYear), rule.maxMonths);

/**
 * Ngày nghỉ hưu gợi ý: ngày 1 của tháng liền sau tháng đủ tuổi nghỉ hưu.
 * Tuổi áp dụng là tuổi của năm mà người đó đủ tuổi. Giới tính khác hoặc chưa ghi: không gợi ý.
 */
export function suggestRetirementDate(
  dob: string,
  gender: 'MALE' | 'FEMALE' | 'OTHER' | null | undefined,
  roadmap: RetirementRoadmap = DEFAULT_RETIREMENT_ROADMAP,
): string | null {
  const rule = gender === 'MALE' ? roadmap.male : gender === 'FEMALE' ? roadmap.female : null;
  if (!rule || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  const [year, month] = dob.split('-').map(Number) as [number, number];
  for (let applied = rule.startYear - 1; applied <= rule.startYear + 100; applied++) {
    const total = month - 1 + requiredMonths(rule, applied);
    const reachYear = year + Math.floor(total / 12);
    if (reachYear <= applied) {
      const reachMonth = total % 12; // 0 = tháng 1
      return new Date(Date.UTC(reachYear, reachMonth + 1, 1)).toISOString().slice(0, 10);
    }
  }
  return null;
}
