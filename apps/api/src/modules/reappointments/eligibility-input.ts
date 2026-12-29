import type { Prisma } from '../../generated/prisma/client.js';
import { toIso, toIsoOrNull } from '../../lib/date.js';
import type { EligibilityInput } from '../../rules/eligibility.js';

/** Dữ liệu để xét điều kiện mở quy trình bổ nhiệm lại; `suspensions` chỉ gồm bản ghi chưa xoá. */
export function eligibilityInput(
  a: Prisma.AppointmentGetPayload<{ include: { person: true; suspensions: true } }>,
  today: string,
  minMonthsByTerm: Record<string, number>,
): EligibilityInput {
  return {
    today,
    endDate: toIso(a.endDate),
    termYears: a.termYears,
    retirementDate: toIsoOrNull(a.person.retirementDate),
    minMonthsByTerm,
    suspensions: a.suspensions.map((s) => ({
      reasonType: s.reasonType,
      fromDate: toIso(s.fromDate),
      toDate: toIsoOrNull(s.toDate),
    })),
  };
}
