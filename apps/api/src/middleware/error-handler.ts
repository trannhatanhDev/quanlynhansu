import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../lib/app-error.js';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn yêu cầu.'));
};

/** Lỗi do dữ liệu gửi lên hoặc do nhiều người cùng thao tác, không phải lỗi hệ thống. */
function knownError(error: unknown): AppError | null {
  const type = (error as { type?: unknown } | null)?.type;
  if (type === 'entity.parse.failed') {
    return new AppError(400, 'BAD_JSON', 'Nội dung JSON không hợp lệ.');
  }
  if (type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.');
  }
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return null;
  switch (error.code) {
    case 'P2002':
      return new AppError(409, 'DUPLICATE', 'Dữ liệu này đã có trong hệ thống.');
    case 'P2020':
    case 'P2033':
      return new AppError(400, 'VALIDATION_ERROR', 'Có giá trị vượt quá giới hạn cho phép.');
    case 'P2034':
      return new AppError(
        409,
        'CONCURRENT_UPDATE',
        'Dữ liệu đang được người khác cập nhật, vui lòng thử lại.',
      );
    default:
      return null;
  }
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  const known = error instanceof AppError ? error : knownError(error);
  if (known) {
    res.status(known.status).json({ error: { code: known.code, message: known.message } });
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Dữ liệu gửi lên không hợp lệ.',
        fields: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  console.error(error);
  res
    .status(500)
    .json({ error: { code: 'INTERNAL_ERROR', message: 'Lỗi hệ thống, vui lòng thử lại.' } });
};
