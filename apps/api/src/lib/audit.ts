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

export async function audit(
  db: PrismaClient | Prisma.TransactionClient,
  { resourceId, ...entry }: AuditEntry,
): Promise<void> {
  await db.auditLog.create({
    data: { ...entry, resourceId: resourceId == null ? null : String(resourceId) },
  });
}
