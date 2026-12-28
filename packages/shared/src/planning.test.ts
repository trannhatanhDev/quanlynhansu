import { describe, expect, it } from 'vitest';
import { defaultTermId, lacksSuccessor } from './planning.js';

describe('chức vụ chưa có người kế cận', () => {
  it('có người giữ mà không có ai được quy hoạch thì thiếu', () => {
    expect(lacksSuccessor(1, 0)).toBe(true);
    expect(lacksSuccessor(2, 1)).toBe(false);
  });

  it('chức vụ không có người giữ không tính là thiếu; theo mức tối thiểu cấu hình', () => {
    expect(lacksSuccessor(0, 0)).toBe(false);
    expect(lacksSuccessor(1, 1, 2)).toBe(true);
    expect(lacksSuccessor(1, 2, 2)).toBe(false);
    expect(lacksSuccessor(1, 0, 0)).toBe(false);
  });
});

describe('nhiệm kỳ mặc định', () => {
  const terms = [
    { id: 1, fromYear: 2020, toYear: 2025, active: true },
    { id: 2, fromYear: 2025, toYear: 2030, active: true },
    { id: 3, fromYear: 2030, toYear: 2035, active: false },
  ];
  it('chọn nhiệm kỳ đang dùng chứa năm hiện tại, nếu không thì mới nhất', () => {
    expect(defaultTermId(terms, 2027)).toBe(2);
    expect(defaultTermId(terms, 2040)).toBe(2);
    expect(defaultTermId([], 2027)).toBeNull();
  });
});
