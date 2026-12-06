import { describe, expect, it } from 'vitest';
import { suggestRetirementDate } from './retirement.js';

describe('gợi ý ngày nghỉ hưu theo lộ trình', () => {
  it('nam: 60 tuổi 3 tháng năm 2021, tăng dần đến 62 tuổi', () => {
    expect(suggestRetirementDate('1961-01-10', 'MALE')).toBe('2021-05-01');
    expect(suggestRetirementDate('1961-10-10', 'MALE')).toBe('2022-05-01');
    expect(suggestRetirementDate('1970-06-15', 'MALE')).toBe('2032-07-01');
    expect(suggestRetirementDate('1960-12-20', 'MALE')).toBe('2021-01-01');
  });

  it('nữ: 55 tuổi 4 tháng năm 2021, tăng dần đến 60 tuổi', () => {
    expect(suggestRetirementDate('1965-05-05', 'FEMALE')).toBe('2020-06-01');
    expect(suggestRetirementDate('1970-03-01', 'FEMALE')).toBe('2027-08-01');
    expect(suggestRetirementDate('1975-03-01', 'FEMALE')).toBe('2034-12-01');
    expect(suggestRetirementDate('1990-03-01', 'FEMALE')).toBe('2050-04-01');
  });

  it('không gợi ý khi thiếu giới tính hoặc ngày sinh sai', () => {
    expect(suggestRetirementDate('1980-01-01', 'OTHER')).toBeNull();
    expect(suggestRetirementDate('1980-01-01', null)).toBeNull();
    expect(suggestRetirementDate('', 'MALE')).toBeNull();
  });
});
