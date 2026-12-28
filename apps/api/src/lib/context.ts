import type { RoleCode } from '@qlns/shared';
import type { Request } from 'express';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { PdfConverter } from '../documents/pdf.js';
import type { EditorSettings } from '../modules/documents/editor.js';
import type { Mailer } from '../mailer/mailer.js';
import { AppError } from './app-error.js';

export interface AppContext {
  prisma: PrismaClient;
  storageDir: string;
  cookieSecure: boolean;
  /** Chuyển Word, Excel sang PDF/A; thay được khi thử. */
  pdfConverter?: PdfConverter;
  /** Gửi email; không có thì chưa cấu hình máy chủ thư. */
  mailer?: Mailer;
  /** Địa chỉ web đặt vào link trong email. */
  appUrl?: string;
  /** Soạn thảo Word trên web (ONLYOFFICE); không có = tắt. */
  editor?: EditorSettings;
}

/** Người đang đăng nhập; đọc lại từ CSDL ở mỗi request nên đổi quyền có tác dụng ngay. */
export interface Actor {
  userId: number;
  username: string;
  fullName: string;
  roleCode: RoleCode;
  mustChangePassword: boolean;
  permissions: Set<string>;
  /** Đơn vị phụ trách gồm cả đơn vị con; null = toàn bộ (ADMIN). */
  unitScope: Set<number> | null;
  sessionId: string;
  ip: string | undefined;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
    }
  }
}

export function actorOf(req: Request): Actor {
  if (!req.actor) throw new AppError(401, 'UNAUTHENTICATED', 'Bạn cần đăng nhập.');
  return req.actor;
}

export function inScope(actor: Actor, unitId: number | null | undefined): boolean {
  if (actor.unitScope === null) return true;
  return unitId != null && actor.unitScope.has(unitId);
}

/** Giá trị lớn nhất của cột INT dùng làm khoá. */
export const MAX_ID = 2_147_483_647;

export function idParam(value: unknown): number {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > MAX_ID) {
    throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy dữ liệu.');
  }
  return id;
}
