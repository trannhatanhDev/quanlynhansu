import { describe, expect, it } from 'vitest';
import { appointmentStatusLabel } from './schemas.js';

const base = {
  status: 'ACTIVE' as const,
  statusDetail: null,
  statusText: null,
  processing: false,
  today: '2026-12-09',
};

describe('appointmentStatusLabel: quá hạn nhiệm kỳ', () => {
  it('quá hạn thì tự hiện Tiếp tục thực hiện nhiệm vụ, kể cả đang có quy trình', () => {
    expect(appointmentStatusLabel({ ...base, endDate: '2026-12-08' })).toBe(
      'Tiếp tục thực hiện nhiệm vụ',
    );
    expect(appointmentStatusLabel({ ...base, endDate: '2026-12-08', processing: true })).toBe(
      'Tiếp tục thực hiện nhiệm vụ',
    );
    expect(appointmentStatusLabel({ ...base, endDate: new Date('2026-01-01') })).toBe(
      'Tiếp tục thực hiện nhiệm vụ',
    );
  });

  it('chưa quá hạn (kể cả đúng ngày hết hạn) thì giữ cách hiện cũ', () => {
    expect(appointmentStatusLabel({ ...base, endDate: '2026-12-09' })).toBe('Đang giữ');
    expect(appointmentStatusLabel({ ...base, endDate: '2027-01-01', processing: true })).toBe(
      'Đang thực hiện quy trình',
    );
    expect(appointmentStatusLabel(base)).toBe('Đang giữ');
  });

  it('trạng thái chuyên viên đã chọn, và đã kết thúc, không bị ghi đè', () => {
    const past = { ...base, endDate: '2020-01-01' };
    expect(appointmentStatusLabel({ ...past, statusDetail: 'IN_PROCESS' })).toBe(
      'Đang thực hiện quy trình',
    );
    expect(
      appointmentStatusLabel({ ...past, statusDetail: 'OTHER', statusText: 'Nghỉ chờ hưu' }),
    ).toBe('Nghỉ chờ hưu');
    expect(appointmentStatusLabel({ ...past, status: 'ENDED' })).toBe('Đã kết thúc');
  });
});

describe('ký hiệu điền sẵn của các bước', () => {
  it('bước 1 điền sẵn ĐHSPKT-TCHC vào form tạo văn bản; bước khác không', async () => {
    const { REAPPOINT_STEPS } = await import('./reappointment.js');
    expect(REAPPOINT_STEPS.find((s) => s.no === 1)?.defaultFormSymbol).toBe('ĐHSPKT-TCHC');
    expect(REAPPOINT_STEPS.filter((s) => s.no !== 1).some((s) => s.defaultFormSymbol)).toBe(false);
  });
});
