import { MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES } from '@qlns/shared';
import type { RequestHandler } from 'express';
import multer from 'multer';
import { AppError } from '../../lib/app-error.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_UPLOAD_FILES, fields: 10 },
  // Giữ đúng tên file tiếng Việt.
  defParamCharset: 'utf8',
}).array('files');

/** Phải đặt sau kiểm tra quyền để người không có quyền không đẩy được dữ liệu lên. */
export const receiveFiles: RequestHandler = (req, res, next) => {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const message =
        error.code === 'LIMIT_FILE_SIZE'
          ? `Mỗi file tối đa ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`
          : `Mỗi lần chỉ gửi tối đa ${MAX_UPLOAD_FILES} file.`;
      next(new AppError(400, 'UPLOAD_LIMIT', message));
      return;
    }
    next(error);
  });
};
