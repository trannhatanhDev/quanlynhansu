import argon2 from 'argon2';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

/** Lớp xác thực thay thế được; sau này thêm SSO Microsoft 365. */
export interface AuthProvider {
  authenticate(username: string, password: string): Promise<{ userId: number }>;
}

const invalid = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu không đúng.');

export function passwordProvider(prisma: PrismaClient): AuthProvider {
  // Băm giả để thời gian phản hồi không tiết lộ tài khoản có tồn tại hay không.
  const dummyHash = argon2.hash('khong-phai-mat-khau-that');
  return {
    async authenticate(username, password) {
      const user = await prisma.user.findFirst({ where: { username, deletedAt: null } });
      if (!user) {
        await argon2.verify(await dummyHash, password);
        throw invalid();
      }
      if (user.lockedUntil && user.lockedUntil > new Date()) {
        throw new AppError(
          429,
          'ACCOUNT_LOCKED',
          `Tài khoản tạm khoá do nhập sai nhiều lần. Thử lại sau ${LOCK_MINUTES} phút.`,
        );
      }
      if (!(await argon2.verify(user.passwordHash, password))) {
        const updated = await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: { increment: 1 } },
        });
        if (updated.failedLoginCount >= MAX_FAILED_LOGINS) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedLoginCount: 0,
              lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000),
            },
          });
        }
        throw invalid();
      }
      if (!user.active) throw invalid();
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
      return { userId: user.id };
    },
  };
}
