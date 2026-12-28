import { describe, expect, it } from 'vitest';
import { addMonthsToIsoDate, evaluateDossierItem } from './dossier.js';
import { decisionDateWarnings, newTermWarnings, suggestTermEnd } from './reappointment.js';

const item = {
  provided: true,
  issuedDate: '2026-06-30',
  validityMonths: 6,
  optional: false,
  reviewDate: '2026-12-30',
};

describe('thành phần hồ sơ Điều 34', () => {
  it('đúng 6 tháng vẫn còn hiệu lực, quá 1 ngày thì hết', () => {
    expect(evaluateDossierItem(item)).toEqual({ state: 'EXPIRING', validUntil: '2026-12-30' });
    expect(evaluateDossierItem({ ...item, reviewDate: '2026-12-31' }).state).toBe('EXPIRED');
    expect(evaluateDossierItem({ ...item, reviewDate: '2026-11-29' }).state).toBe('OK');
  });

  it('cộng tháng rơi vào ngày không có thì lấy cuối tháng', () => {
    expect(addMonthsToIsoDate('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonthsToIsoDate('2027-08-31', 6)).toBe('2028-02-29');
  });

  it('thiếu, không bắt buộc, chưa ghi ngày, không quy định hiệu lực', () => {
    expect(evaluateDossierItem({ ...item, provided: false }).state).toBe('MISSING');
    expect(evaluateDossierItem({ ...item, provided: false, optional: true }).state).toBe(
      'OPTIONAL',
    );
    expect(evaluateDossierItem({ ...item, issuedDate: null }).state).toBe('NO_DATE');
    expect(evaluateDossierItem({ ...item, issuedDate: null, validityMonths: null }).state).toBe(
      'OK',
    );
  });
});

describe('nhiệm kỳ mới theo Điều 35', () => {
  it('gợi ý ngày hết nhiệm kỳ không vượt quá ngày nghỉ hưu', () => {
    expect(suggestTermEnd('2027-01-10', 5, null)).toBe('2032-01-10');
    expect(suggestTermEnd('2027-01-10', 5, '2030-04-01')).toBe('2030-04-01');
    expect(suggestTermEnd('2027-01-10', 5, '2032-01-10')).toBe('2032-01-10');
    // Ngày nghỉ hưu đã qua thì không dùng để gợi ý, chỉ cảnh báo.
    expect(suggestTermEnd('2027-01-10', 5, '2026-01-01')).toBe('2032-01-10');
  });

  it('cảnh báo khi nhiệm kỳ vượt ngày nghỉ hưu; đúng ngày thì không', () => {
    expect(newTermWarnings('2030-04-02', '2030-04-01')).toHaveLength(1);
    expect(newTermWarnings('2030-04-01', '2030-04-01')).toEqual([]);
    expect(newTermWarnings('2030-04-02', null)).toEqual([]);
  });

  it('quyết định ký sau ngày hết nhiệm kỳ cũ thì cảnh báo cách tính thời hạn', () => {
    const at = (date: string) =>
      decisionDateWarnings(date, '2027-06-01', '2026-10-01', '2027-03-15');
    expect(at('2027-03-15')).toEqual([]);
    expect(at('2027-03-16')).toHaveLength(1);
    expect(decisionDateWarnings('2027-03-16', '2027-06-01', '2026-10-01')).toEqual([]);
  });
});
