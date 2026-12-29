import { DEFAULT_TERM_YEARS } from '@qlns/shared';
import type { Prisma } from '../generated/prisma/client.js';

/** Số năm nhiệm kỳ mặc định trong cấu hình (1–10). */
export async function defaultTermYears(db: Prisma.TransactionClient): Promise<number> {
  const row = await db.setting.findUnique({ where: { key: 'appointment.default_term_years' } });
  const years = Number(row?.value);
  return Number.isInteger(years) && years >= 1 && years <= 10 ? years : DEFAULT_TERM_YEARS;
}
