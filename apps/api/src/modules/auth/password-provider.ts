import argon2 from 'argon2';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { clearAttempts, reserveAttempt } from './login-attempts.js';

/** Lớp xác thực thay thế được; sau này thêm SSO Microsoft 365. */
export interface AuthProvider {
  authenticate(username: string, password: string, ip: string): Promise<{ userId: number }>;
}

const invalid = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Tên đăng nhập hoặc mật khẩu không đúng.');

export function passwordProvider(prisma: PrismaClient): AuthProvider {
  // Băm giả để thời gian phản hồi không tiết lộ tài khoản có tồn tại hay không.
  const dummyHash = argon2.hash('khong-phai-mat-khau-that');
  return {
    async authenticate(username, password, ip) {
      // Kiểm tra trước khi tìm tài khoản để không lộ tài khoản có tồn tại hay không.
      await reserveAttempt(prisma, username, ip);
      const user = await prisma.user.findFirst({ where: { username, deletedAt: null } });
      if (!user) {
        await argon2.verify(await dummyHash, password);
        throw invalid();
      }
      if (!(await argon2.verify(user.passwordHash, password))) throw invalid();
      if (!user.active) throw invalid();
      await clearAttempts(prisma, username, ip);
      return { userId: user.id };
    },
  };
}
