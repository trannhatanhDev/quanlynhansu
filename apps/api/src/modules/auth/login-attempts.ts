/**
 * Giới hạn đăng nhập sai theo cặp tên đăng nhập + địa chỉ IP. Không khoá cả tài khoản, vì như vậy
 * người ngoài chỉ cần gõ sai vài lần là chặn được người khác đăng nhập.
 */
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
const lockMs = LOCK_MINUTES * 60_000;

/** Dòng đang bị khoá: đã quá số lần cho phép và chưa hết thời gian chờ. */
const lockedWhere = (now: Date) =>
  ({
    failedCount: { gte: MAX_FAILED_LOGINS },
    countedAt: { gt: new Date(now.getTime() - lockMs) },
  }) satisfies Prisma.LoginAttemptWhereInput;

/**
 * Ghi nhận một lần thử trước khi so mật khẩu (đăng nhập đúng thì xoá), nên gửi nhiều yêu cầu cùng
 * lúc cũng không vượt được giới hạn. Lần thử bị chặn không kéo dài thời gian khoá.
 */
export async function reserveAttempt(prisma: PrismaClient, username: string, ip: string) {
  const now = new Date();
  const expired = new Date(now.getTime() - lockMs);
  await prune(prisma, expired);
  const attempt = await prisma.$transaction(async (tx) => {
    // MySQL gán lần lượt từ trái sang phải: counted_at dùng failed_count vừa tăng.
    await tx.$executeRaw`
      INSERT INTO login_attempts (username, ip, failed_count, counted_at)
      VALUES (${username}, ${ip}, 1, ${now})
      ON DUPLICATE KEY UPDATE
        failed_count = IF(counted_at <= ${expired}, 1, failed_count + 1),
        counted_at = IF(failed_count <= ${MAX_FAILED_LOGINS}, ${now}, counted_at)`;
    return tx.loginAttempt.findUniqueOrThrow({ where: { username_ip: { username, ip } } });
  });
  if (attempt.failedCount > MAX_FAILED_LOGINS) {
    throw new AppError(
      429,
      'LOGIN_LOCKED',
      `Đăng nhập sai nhiều lần từ máy này. Thử lại sau ${LOCK_MINUTES} phút.`,
    );
  }
}

/** Xoá dòng đã hết hạn; đọc trước rồi xoá theo khoá để không khoá cả vùng chỉ mục khi đăng nhập dồn. */
async function prune(prisma: PrismaClient, expired: Date) {
  const old = await prisma.loginAttempt.findMany({
    where: { countedAt: { lte: expired } },
    select: { username: true, ip: true },
    take: 100,
  });
  if (old.length === 0) return;
  await prisma.loginAttempt.deleteMany({ where: { OR: old, countedAt: { lte: expired } } });
}

/** Đăng nhập đúng thì bỏ số lần sai của máy đó; đặt lại mật khẩu thì bỏ ở mọi máy. */
export async function clearAttempts(prisma: PrismaClient, username: string, ip?: string) {
  await prisma.loginAttempt.deleteMany({ where: { username, ...(ip !== undefined && { ip }) } });
}

/** Tên đăng nhập đang bị khoá tạm ở ít nhất một máy. */
export async function lockedUsernames(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<Set<string>> {
  const rows = await prisma.loginAttempt.findMany({
    where: lockedWhere(new Date()),
    select: { username: true },
  });
  return new Set(rows.map((r) => r.username.toLowerCase()));
}
