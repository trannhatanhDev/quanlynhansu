import { describe, expect, it } from 'vitest';
import {
  actualEndDate,
  ageGroupLabel,
  ageOn,
  alertLevel,
  alertLevelRange,
  evaluateDeadline,
  subtractWorkingDays,
  validLevels,
} from './deadlines.js';

const levels = { prepare: 180, notify: 120, urgent: 90 };

describe('mức cảnh báo', () => {
  it('xếp theo số ngày còn lại', () => {
    expect(alertLevel(200, levels)).toBeNull();
    expect(alertLevel(180, levels)).toBe('PREPARE');
    expect(alertLevel(120, levels)).toBe('NOTIFY');
    expect(alertLevel(90, levels)).toBe('URGENT');
    expect(alertLevel(0, levels)).toBe('URGENT');
    expect(alertLevel(-1, levels)).toBe('OVERDUE');
  });

  it('mức khẩn không nhỏ hơn 90 và các mức giảm dần', () => {
    expect(validLevels(levels)).toBe(true);
    expect(validLevels({ prepare: 180, notify: 120, urgent: 60 })).toBe(false);
    expect(validLevels({ prepare: 100, notify: 120, urgent: 90 })).toBe(false);
  });
});

describe('ngày làm việc', () => {
  it('lùi qua cuối tuần và ngày nghỉ', () => {
    // 2026-12-07 là thứ Hai: lùi 1 ngày làm việc về thứ Sáu 04/12.
    expect(subtractWorkingDays('2026-12-07', 1)).toBe('2026-12-04');
    expect(subtractWorkingDays('2026-12-07', 1, ['2026-12-04'])).toBe('2026-12-03');
    expect(subtractWorkingDays('2026-12-09', 2)).toBe('2026-12-07');
  });
});

describe('cờ trạng thái', () => {
  const base = {
    today: '2026-12-10',
    noticeIssued: false,
    decided: false,
    notifyDueDays: 90,
    decisionWorkingDays: 1,
    levels,
  };

  it('trễ hạn thông báo khi quá mốc 90 ngày mà chưa phát hành bước 1', () => {
    expect(evaluateDeadline({ ...base, endDate: '2027-03-10' }).flags).toEqual([]);
    expect(evaluateDeadline({ ...base, endDate: '2027-03-09' }).flags).toContain('NOTICE_LATE');
    expect(
      evaluateDeadline({ ...base, endDate: '2027-03-09', noticeIssued: true }).flags,
    ).not.toContain('NOTICE_LATE');
  });

  it('quyết định trễ khi chỉ còn dưới 1 ngày làm việc', () => {
    // 2026-12-14 là thứ Hai; hạn quyết định là thứ Sáu 11/12.
    expect(
      evaluateDeadline({ ...base, today: '2026-12-12', endDate: '2026-12-14' }).flags,
    ).toContain('DECISION_LATE');
    expect(
      evaluateDeadline({ ...base, today: '2026-12-11', endDate: '2026-12-14' }).flags,
    ).not.toContain('DECISION_LATE');
  });

  it('quá hạn khi hết nhiệm kỳ chưa có quyết định; có quyết định thì không cảnh báo', () => {
    expect(evaluateDeadline({ ...base, endDate: '2026-12-01' }).level).toBe('OVERDUE');
    expect(evaluateDeadline({ ...base, endDate: '2026-12-01', decided: true }).level).toBeNull();
  });
});

describe('tuổi', () => {
  it('tính tuổi và nhóm tuổi', () => {
    expect(ageOn('1980-12-11', '2026-12-10')).toBe(45);
    expect(ageOn('1980-12-10', '2026-12-10')).toBe(46);
    expect(ageGroupLabel(39)).toBe('Dưới 40');
    expect(ageGroupLabel(55)).toBe('55–59');
    expect(ageGroupLabel(61)).toBe('Từ 60');
  });
});

import { timelineGaps } from './deadlines.js';

describe('khoảng trống trên timeline', () => {
  const item = (startDate: string, endDate: string, concurrent = false) => ({
    startDate,
    endDate,
    concurrent,
  });
  it('tìm khoảng trống giữa các giai đoạn, bỏ qua kiêm nhiệm', () => {
    const gaps = timelineGaps([
      item('2015-01-10', '2020-01-09'),
      item('2020-03-01', '2025-02-28'),
      item('2019-01-01', '2026-01-01', true),
      item('2025-03-01', '2030-02-28'),
    ]);
    expect(gaps).toEqual([{ from: '2020-01-10', to: '2020-02-29', days: 51 }]);
  });
});

describe('khoảng ngày của mức cảnh báo', () => {
  it('khớp với cách tính mức theo số ngày còn lại, kể cả hai đầu mốc', () => {
    const today = '2026-12-28';
    const names = ['OVERDUE', 'URGENT', 'NOTIFY', 'PREPARE'] as const;
    for (let days = -400; days <= 400; days++) {
      const end = new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
      const matched = names.filter((name) => {
        const { from, to } = alertLevelRange(name, levels, today);
        return (!from || end >= from) && end <= to;
      });
      const expected = alertLevel(days, levels);
      expect(matched).toEqual(expected ? [expected] : []);
    }
  });
});

describe('ngày thôi giữ trên timeline', () => {
  const term = (startDate: string, endDate: string, status = 'ENDED', positionId = 1) => ({
    positionId,
    unitId: 1,
    status,
    startDate,
    endDate,
  });
  it('bổ nhiệm lại trước hạn: lần cũ kết thúc vào ngày bắt đầu lần sau', () => {
    const old = term('2022-01-10', '2027-02-26');
    const next = term('2026-12-28', '2031-12-28', 'ACTIVE');
    expect(actualEndDate(old, [old, next])).toBe('2026-12-28');
    expect(actualEndDate(next, [old, next])).toBe('2031-12-28');
  });
  it('không cắt khi lần sau là chức vụ khác, khi còn khoảng trống hoặc khi vẫn đang giữ', () => {
    const old = term('2022-01-10', '2027-02-26');
    expect(actualEndDate(old, [old, term('2026-01-01', '2031-01-01', 'ACTIVE', 2)])).toBe(
      old.endDate,
    );
    expect(actualEndDate(old, [old, term('2027-06-01', '2032-06-01', 'ACTIVE')])).toBe(old.endDate);
    const held = { ...old, status: 'ACTIVE' };
    expect(actualEndDate(held, [held, term('2026-01-01', '2031-01-01')])).toBe(old.endDate);
  });
});
