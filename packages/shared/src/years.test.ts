import { describe, expect, it } from 'vitest';
import { RATINGS, ratingEntrySchema } from './index.js';
import { cleanYearInput, yearInputError } from './years.js';

describe('ô nhập năm', () => {
  it('chỉ giữ chữ số, tối đa 4', () => {
    expect(cleanYearInput('2028')).toBe('2028');
    expect(cleanYearInput('2a0D2.8')).toBe('2028');
    expect(cleanYearInput('202812')).toBe('2028');
    expect(cleanYearInput(undefined)).toBe('');
  });

  it('chấp nhận năm 4 chữ số trong khoảng cho phép', () => {
    expect(yearInputError('2026', 2026)).toBeNull();
    expect(yearInputError('2027', 2026)).toBe('Năm từ 2000 đến 2026');
    expect(yearInputError('202')).toBe('Năm gồm đúng 4 chữ số (xxxx)');
    expect(yearInputError('dddd')).toBe('Năm gồm đúng 4 chữ số (xxxx)');
    expect(yearInputError('1999', 2026)).toBe('Năm từ 2000 đến 2026');
  });

  it('máy chủ cũng từ chối năm chưa tới', () => {
    const year = new Date().getFullYear();
    expect(ratingEntrySchema.safeParse({ year, rating: RATINGS[0] }).success).toBe(true);
    expect(ratingEntrySchema.safeParse({ year: year + 1, rating: RATINGS[0] }).success).toBe(false);
  });
});
