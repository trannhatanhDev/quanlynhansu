import { describe, expect, it } from 'vitest';
import { addYearsToIsoDate, isValidIsoDate } from './dates.js';
import { nationalId } from './schemas.js';

describe('ngày và định danh', () => {
  it('từ chối ngày không tồn tại', () => {
    expect(isValidIsoDate('2026-02-30')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
  });

  it('cộng năm nhiệm kỳ, xử lý 29/02', () => {
    expect(addYearsToIsoDate('2026-12-05', 5)).toBe('2031-12-05');
    expect(addYearsToIsoDate('2028-02-29', 5)).toBe('2033-02-28');
  });

  it('CCCD đúng 12 chữ số', () => {
    expect(nationalId.safeParse('001099012345').success).toBe(true);
    expect(nationalId.safeParse('00109901234').success).toBe(false);
    expect(nationalId.safeParse('00109901234a').success).toBe(false);
  });
});
