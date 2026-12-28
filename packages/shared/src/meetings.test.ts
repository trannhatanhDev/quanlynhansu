import { describe, expect, it } from 'vitest';
import { expandQualification } from './documents.js';
import {
  agreeRatio,
  conclusionMismatch,
  conclusionWarning,
  formatRatio,
  suggestConclusion,
  validateVotes,
  voteSchema,
  type VoteFigures,
} from './meetings.js';

const ok: VoteFigures = {
  summoned: 20,
  present: 18,
  issued: 18,
  collected: 18,
  valid: 17,
  invalid: 1,
  agree: 15,
  disagree: 2,
};

describe('kiểm tra số liệu phiếu', () => {
  it('số liệu đúng thì không có lỗi', () => {
    expect(validateVotes(ok)).toEqual([]);
  });

  it('bắt từng ràng buộc', () => {
    expect(validateVotes({ ...ok, present: 21 })).toHaveLength(1);
    expect(validateVotes({ ...ok, collected: 19, valid: 18, agree: 16 })).toHaveLength(1);
    expect(validateVotes({ ...ok, invalid: 2 })).not.toEqual([]);
    expect(validateVotes({ ...ok, disagree: 3 })).toHaveLength(1);
  });

  it('không phát nhiều phiếu hơn số người theo mẫu số của loại hội nghị', () => {
    const absent = { ...ok, present: 17 };
    expect(validateVotes({ ...ok, summoned: 18, issued: 19 })).toHaveLength(1);
    expect(validateVotes(absent, 'PRESENT')).toHaveLength(1);
    expect(validateVotes(absent, 'SUMMONED')).toEqual([]);
  });

  it('nhận ra kết luận khác tỷ lệ; chưa đủ căn cứ thì không', () => {
    expect(conclusionMismatch({ ...ok, conclusion: 'ABOVE_HALF' }, 'PRESENT')).toBe(false);
    expect(conclusionMismatch({ ...ok, conclusion: 'BELOW_HALF' }, 'PRESENT')).toBe(true);
    expect(conclusionMismatch({ ...ok, conclusion: 'BELOW_HALF' }, null)).toBe(false);
    expect(conclusionMismatch({ ...ok, conclusion: null }, 'PRESENT')).toBe(false);
  });

  it('schema từ chối số âm, số lẻ và số liệu lệch', () => {
    expect(voteSchema.safeParse(ok).success).toBe(true);
    expect(voteSchema.safeParse({ ...ok, agree: -1 }).success).toBe(false);
    expect(voteSchema.safeParse({ ...ok, agree: 1.5 }).success).toBe(false);
    expect(voteSchema.safeParse({ ...ok, disagree: 5 }).success).toBe(false);
  });
});

describe('tỷ lệ đồng ý và gợi ý kết luận', () => {
  it('tính theo mẫu số của loại hội nghị', () => {
    expect(agreeRatio(ok, 'PRESENT')).toBeCloseTo(83.33, 2);
    expect(agreeRatio(ok, 'SUMMONED')).toBeCloseTo(75, 2);
    expect(agreeRatio(ok, null)).toBeNull();
    expect(agreeRatio({ ...ok, present: 0 }, 'PRESENT')).toBeNull();
  });

  it('phân loại trên, đúng và dưới 50%', () => {
    const base = { ...ok, summoned: 10, present: 10 };
    expect(suggestConclusion({ ...base, agree: 6 }, 'PRESENT')).toBe('ABOVE_HALF');
    expect(suggestConclusion({ ...base, agree: 5 }, 'PRESENT')).toBe('EQUAL_HALF');
    expect(suggestConclusion({ ...base, agree: 4 }, 'PRESENT')).toBe('BELOW_HALF');
    expect(suggestConclusion(base, null)).toBeNull();
  });

  it('chỉ cảnh báo khi không vượt quá một nửa', () => {
    expect(conclusionWarning('ABOVE_HALF')).toBeNull();
    expect(conclusionWarning('EQUAL_HALF')).not.toBeNull();
    expect(conclusionWarning('BELOW_HALF')).not.toBeNull();
  });

  it('định dạng tỷ lệ kiểu Việt Nam', () => {
    expect(formatRatio(83.333)).toBe('83,33%');
    expect(formatRatio(null)).toBe('');
  });
});

describe('trình độ in vào văn bản', () => {
  it('viết đầy đủ học hàm, học vị', () => {
    expect(expandQualification('TS.')).toBe('Tiến sĩ');
    expect(expandQualification('PGS.TS.')).toBe('Phó giáo sư, Tiến sĩ');
    expect(expandQualification('ThS')).toBe('Thạc sĩ');
    expect(expandQualification('Tiến sĩ')).toBe('Tiến sĩ');
    expect(expandQualification('')).toBe('');
    const catalog = [{ name: 'TS.', fullName: 'Tiến sĩ Kỹ thuật' }];
    expect(expandQualification('TS.', catalog)).toBe('Tiến sĩ Kỹ thuật');
  });
});
