import { describe, expect, it } from 'vitest';
import { cleanYearInput, yearInputError } from './years.js';

describe('ô nhập năm', () => {
  it('chỉ giữ chữ số, tối đa 4', () => {
    expect(cleanYearInput('2028')).toBe('2028');
    expect(cleanYearInput('2a0D2.8')).toBe('2028');
    expect(cleanYearInput('202812')).toBe('2028');
    expect(cleanYearInput(undefined)).toBe('');
  });

  it('chấp nhận năm 4 chữ số trong khoảng cho phép', () => {
    expect(yearInputError('2028')).toBeNull();
    expect(yearInputError('202')).toBe('Năm gồm đúng 4 chữ số (xxxx)');
    expect(yearInputError('dddd')).toBe('Năm gồm đúng 4 chữ số (xxxx)');
    expect(yearInputError('1999')).toBe('Năm từ 2000 đến 2100');
  });
});
