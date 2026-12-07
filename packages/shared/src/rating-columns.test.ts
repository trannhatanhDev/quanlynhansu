import { describe, expect, it } from 'vitest';
import { ratingColumnHeader, ratingColumnYear, ratingYears } from './schemas.js';

describe('cột xếp loại trong Excel', () => {
  it('mẫu mới là ba năm liền trước, ghi rõ năm', () => {
    expect(ratingYears(2026).map(ratingColumnHeader)).toEqual([
      'Xếp loại năm 2023',
      'Xếp loại năm 2024',
      'Xếp loại năm 2025',
    ]);
  });

  it('lấy năm theo tiêu đề trong file, kể cả mẫu cũ', () => {
    expect(ratingColumnYear('Xếp loại năm 2023', 2030)).toBe(2023);
    expect(ratingColumnYear('Xếp loại năm -2', 2026)).toBe(2024);
    expect(ratingColumnYear('Xếp loại năm hiện tại', 2026)).toBe(2026);
    expect(ratingColumnYear('Nhiệm kỳ', 2026)).toBeNull();
  });
});
