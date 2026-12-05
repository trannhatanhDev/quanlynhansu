import type { RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';
import { actorOf, type AppContext } from '../lib/context.js';
import { loadActor } from '../modules/auth/session.js';

/**
 * Chống CSRF: ngoài cookie SameSite=Strict, request làm thay đổi dữ liệu phải có header riêng.
 * Trang web khác không tự gắn được header này vì API không bật CORS.
 */
export const requireAppHeader: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('x-requested-with') === 'qlns') {
    next();
    return;
  }
  next(new AppError(403, 'CSRF', 'Yêu cầu không hợp lệ.'));
};

export function authenticate(context: AppContext): RequestHandler {
  return async (req, _res, next) => {
    req.actor = (await loadActor(context, req)) ?? undefined;
    next();
  };
}

/** Bắt buộc đăng nhập và đã đổi mật khẩu lần đầu. */
export const requireLogin: RequestHandler = (req, _res, next) => {
  if (actorOf(req).mustChangePassword) {
    throw new AppError(403, 'PASSWORD_CHANGE_REQUIRED', 'Bạn cần đổi mật khẩu trước khi tiếp tục.');
  }
  next();
};

/** Có đủ tất cả quyền liệt kê. */
export function requirePermission(...codes: string[]): RequestHandler {
  return (req, _res, next) => {
    const { permissions } = actorOf(req);
    if (!codes.every((code) => permissions.has(code))) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    next();
  };
}
