import type { Prisma, PrismaClient } from '../generated/prisma/client.js';

export interface AuditEntry {
  userId: number | null;
  action: string;
  resource: string;
  resourceId?: number | string | null;
  /** Không ghi mật khẩu, số CCCD vào nhật ký. */
  detail?: Prisma.InputJsonValue;
  ip?: string;
}

/** Khoá không bao giờ được ghi vào nhật ký: mật khẩu, mã băm, token, số CCCD (CLAUDE.md mục 8). */
const SENSITIVE_KEY = /password|passwd|mat_?khau|hash|token|secret|national_?id|cccd|cmnd/i;

export function redact(value: unknown, depth = 0): Prisma.InputJsonValue | null {
  if (value === null || value === undefined) return null;
  if (depth > 6) return '[quá sâu]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, v]) => [
        key,
        SENSITIVE_KEY.test(key) ? '[đã ẩn]' : redact(v, depth + 1),
      ]),
    ) as Prisma.InputJsonObject;
  }
  return value as string | number | boolean;
}

export async function audit(
  db: PrismaClient | Prisma.TransactionClient,
  { resourceId, ...entry }: AuditEntry,
): Promise<void> {
  await db.auditLog.create({
    data: {
      ...entry,
      detail: entry.detail === undefined ? undefined : (redact(entry.detail) ?? undefined),
      resourceId: resourceId == null ? null : String(resourceId),
    },
  });
}
