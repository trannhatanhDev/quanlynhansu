import type { StepStatusCode } from '@qlns/shared';
import { describe, expect, it } from 'vitest';
import { addMonths, checkEligibility, type EligibilityInput } from '../src/rules/eligibility.js';
import {
  assertCanComplete,
  assertAttachable,
  assertEditable,
  completionWarnings,
  planReopen,
  type StepState,
} from '../src/workflow/reappointment.js';

const base: EligibilityInput = {
  today: '2026-12-05',
  endDate: '2027-01-10',
  termYears: 5,
  retirementDate: '2040-01-01',
  minMonthsByTerm: { '5': 24, '3': 18 },
  suspensions: [],
};

describe('điều kiện mở quy trình', () => {
  it('đúng 24 tháng (5 năm) và 18 tháng (3 năm) thì được mở, thiếu một ngày thì chặn', () => {
    for (const [termYears, months] of [
      [5, 24],
      [3, 18],
    ] as const) {
      const exact = addMonths(base.endDate, months);
      expect(checkEligibility({ ...base, termYears, retirementDate: exact }).blockers).toEqual([]);
      const short = new Date(Date.parse(exact) - 86_400_000).toISOString().slice(0, 10);
      expect(checkEligibility({ ...base, termYears, retirementDate: short }).blockers).toHaveLength(
        1,
      );
    }
  });

  it('thiếu ngày nghỉ hưu hoặc nhiệm kỳ chưa cấu hình thì chỉ cảnh báo', () => {
    expect(checkEligibility({ ...base, retirementDate: null })).toMatchObject({
      blockers: [],
      warnings: [expect.stringContaining('ngày nghỉ hưu')],
    });
    expect(checkEligibility({ ...base, termYears: 4 }).warnings).toHaveLength(1);
  });

  it('tạm hoãn chỉ chặn khi đang trong thời gian', () => {
    const suspension = { reasonType: 'MATERNITY' as const, fromDate: '2026-12-05', toDate: null };
    expect(checkEligibility({ ...base, suspensions: [suspension] }).blockers).toHaveLength(1);
    expect(
      checkEligibility({
        ...base,
        suspensions: [{ ...suspension, fromDate: '2026-01-01', toDate: '2026-12-04' }],
      }).blockers,
    ).toEqual([]);
  });
});

const make = (statuses: StepStatusCode[]): StepState[] =>
  Array.from({ length: 8 }, (_, i) => ({
    stepNo: i + 1,
    status: statuses[i] ?? 'NOT_STARTED',
    needsReview: false,
    evidenceCount: 1,
    input: { number: '1', symbol: 'TTr', date: '2026-01-01', result: 'AGREE' as const },
    output: { number: '2', symbol: 'QĐ', date: '2026-01-02' },
  }));
const ok = { confirm: false, note: '' };

describe('bước 5: cảnh báo hội nghị', () => {
  const step5 = (meetings: { total: number; incomplete: number; notAbove: number }) => ({
    ...make(['COMPLETED', 'COMPLETED', 'COMPLETED', 'COMPLETED', 'ISSUED'])[4]!,
    meetings,
  });

  it('đủ kết quả, trên 50% thì không cảnh báo', () => {
    expect(completionWarnings(step5({ total: 3, incomplete: 0, notAbove: 0 }))).toEqual([]);
  });

  it('chưa có hội nghị, thiếu kết quả, không vượt 50% đều cảnh báo nhưng không chặn', () => {
    expect(completionWarnings(step5({ total: 0, incomplete: 0, notAbove: 0 }))).toHaveLength(1);
    expect(completionWarnings(step5({ total: 3, incomplete: 2, notAbove: 0 }))[0]).toMatch(
      /2 hội nghị/,
    );
    expect(completionWarnings(step5({ total: 3, incomplete: 0, notAbove: 1 }))[0]).toMatch(/50%/);
  });
});

describe('máy trạng thái', () => {
  it('không cần làm tuần tự; quy trình hoàn thành vẫn bổ sung được', () => {
    expect(assertEditable('IN_PROGRESS', make(['DRAFTING']), 7).stepNo).toBe(7);
    const done = make(['COMPLETED']);
    expect(() => assertEditable('IN_PROGRESS', done, 1)).toThrow(/đã hoàn thành/);
    expect(assertAttachable('COMPLETED', done, 1).stepNo).toBe(1);
    expect(assertEditable('COMPLETED', done, 2).stepNo).toBe(2);
    expect(() => assertAttachable('TERMINATED', done, 1)).toThrow(/đã đóng/);
  });

  it('thiếu minh chứng chỉ cảnh báo; cấp trên không đồng ý thì chặn cả bước 8', () => {
    const steps = make(['DRAFTING']);
    steps[0]!.evidenceCount = 0;
    expect(() => assertCanComplete('IN_PROGRESS', steps, 1, ok)).toThrow(/minh chứng/);
    expect(() =>
      assertCanComplete('IN_PROGRESS', steps, 1, { confirm: true, note: 'Bổ sung sau' }),
    ).not.toThrow();
    expect(completionWarnings(steps[7]!, steps)[0]).toMatch(/1, 2, 3, 4, 5, 6, 7/);
    steps[2]!.input.result = 'DISAGREE';
    expect(() => assertCanComplete('IN_PROGRESS', steps, 8, ok)).toThrow(/không đồng ý/);
  });

  it('thiếu số liệu thì phải xác nhận và ghi lý do', () => {
    const steps = make(['DRAFTING']);
    steps[0]!.output = { number: null, symbol: null, date: null };
    expect(() => assertCanComplete('IN_PROGRESS', steps, 1, ok)).toThrow(/xác nhận/);
    expect(() => assertCanComplete('IN_PROGRESS', steps, 1, { confirm: true, note: '' })).toThrow();
    expect(() =>
      assertCanComplete('IN_PROGRESS', steps, 1, { confirm: true, note: 'Bổ sung sau' }),
    ).not.toThrow();
  });

  it('hồ sơ tạm dừng thì không thao tác được', () => {
    expect(() => assertEditable('SUSPENDED', make([]), 1)).toThrow(/tạm dừng/);
  });

  it('mở lại bước gắn cờ các bước sau đã có dữ liệu', () => {
    const steps = make(['COMPLETED', 'COMPLETED', 'DRAFTING']);
    expect(planReopen('IN_PROGRESS', steps, 1)).toEqual({ status: 'ISSUED', flag: [2, 3] });
    expect(() => planReopen('IN_PROGRESS', steps, 3)).toThrow(/chưa hoàn thành/);
  });
});

describe('bước Quyết định: ngày quyết định gõ nhầm', () => {
  const warningsFor = (date: string) => {
    const steps = make(Array.from({ length: 7 }, () => 'COMPLETED' as const));
    const decision = {
      ...steps[7]!,
      output: { number: '9', symbol: 'QĐ', date },
      dates: {
        today: '2026-12-28',
        previousEnd: null,
        newEnd: null,
        retirement: null,
        openedOn: '2026-10-01',
      },
    };
    return completionWarnings(decision, steps);
  };
  it('trong khoảng từ ngày mở quy trình đến hôm nay thì không cảnh báo', () => {
    expect(warningsFor('2026-10-01')).toEqual([]);
    expect(warningsFor('2026-12-28')).toEqual([]);
  });
  it('sau hôm nay hoặc trước ngày mở quy trình thì cảnh báo', () => {
    expect(warningsFor('2026-12-29')).toEqual([expect.stringContaining('sau ngày hôm nay')]);
    expect(warningsFor('2026-09-30')).toEqual([expect.stringContaining('01/10/2026')]);
    expect(warningsFor('2024-12-28')).toHaveLength(1);
  });
});
