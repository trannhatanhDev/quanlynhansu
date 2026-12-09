/**
 * Giao thức WOPI: trình soạn thảo Collabora Online (chạy trong Docker) đọc và ghi lại file Word
 * của văn bản. Trình soạn thảo không có phiên đăng nhập nên mỗi lần mở dùng một mã truy cập
 * ngắn hạn, ký bằng khóa ngẫu nhiên của tiến trình, chỉ có hiệu lực với đúng một văn bản.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import express, { Router } from 'express';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { idParam, type AppContext } from '../../lib/context.js';
import { loadFile, saveFile } from '../../storage/files.js';

const SECRET = randomBytes(32);
export const WOPI_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;

export interface WopiClaims {
  documentId: number;
  userId: number;
  /** Nguồn (origin) của trang web nhúng trình soạn thảo, để nhận lệnh Lưu từ trang. */
  origin: string;
  exp: number;
}

const sign = (payload: string) => createHmac('sha256', SECRET).update(payload).digest('base64url');

export function issueWopiToken(claims: Omit<WopiClaims, 'exp'>, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ ...claims, exp: now + WOPI_TOKEN_TTL_MS })).toString(
    'base64url',
  );
  return `${payload}.${sign(payload)}`;
}

export function readWopiToken(token: unknown, documentId: number, now = Date.now()): WopiClaims {
  const invalid = new AppError(401, 'INVALID_TOKEN', 'Mã truy cập trình soạn thảo không hợp lệ.');
  if (typeof token !== 'string') throw invalid;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) throw invalid;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw invalid;
  let claims: WopiClaims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as WopiClaims;
  } catch {
    throw invalid;
  }
  if (claims.documentId !== documentId || claims.exp < now) throw invalid;
  return claims;
}

export function wopiRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router();

  /** Văn bản còn tồn tại và người mở còn được dùng hệ thống. */
  async function load(documentId: number, token: unknown) {
    const claims = readWopiToken(token, documentId);
    const [document, user] = await Promise.all([
      prisma.document.findFirst({
        where: { id: documentId, deletedAt: null },
        include: { file: true, pdfFile: true },
      }),
      prisma.user.findFirst({ where: { id: claims.userId, deletedAt: null, active: true } }),
    ]);
    if (!document || !user) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    return { claims, document, user };
  }

  router.get('/files/:id', async (req, res) => {
    const { claims, document, user } = await load(idParam(req.params.id), req.query.access_token);
    res.json({
      BaseFileName: document.file.originalName,
      Size: document.file.size,
      OwnerId: String(document.createdById),
      UserId: String(user.id),
      UserFriendlyName: user.fullName,
      // Mỗi lần lưu là một file mới nên đường dẫn đổi theo phiên bản.
      Version: document.file.path,
      UserCanWrite: true,
      UserCanNotWriteRelative: true,
      SupportsUpdate: true,
      PostMessageOrigin: claims.origin,
      // Văn bản nhân sự: không cho chia sẻ ra ngoài từ trình soạn thảo.
      EnableShare: false,
      HideExportOption: true,
    });
  });

  router.get('/files/:id/contents', async (req, res) => {
    const { document } = await load(idParam(req.params.id), req.query.access_token);
    res.type('application/octet-stream').send(await loadFile(storageDir, document.file.path));
  });

  router.post(
    '/files/:id/contents',
    express.raw({ type: () => true, limit: '25mb' }),
    async (req, res) => {
      const id = idParam(req.params.id);
      const { document, user } = await load(id, req.query.access_token);
      const content = req.body as unknown;
      // File Word, Excel là gói zip (PK).
      if (
        !Buffer.isBuffer(content) ||
        content.length < 4 ||
        content.subarray(0, 2).toString() !== 'PK'
      ) {
        throw new AppError(400, 'BAD_FILE', 'Nội dung gửi lên không phải file Word, Excel.');
      }
      const extension = document.file.path.endsWith('.xlsx') ? 'xlsx' : 'docx';
      const path = await saveFile(storageDir, 'generated', extension, content);
      const oldPath = document.file.path;
      try {
        await prisma.$transaction(async (tx) => {
          await tx.storedFile.update({
            where: { id: document.fileId },
            data: { path, size: content.length },
          });
          // Bản PDF/A cũ không còn khớp nội dung: phải xuất lại.
          await tx.document.update({ where: { id }, data: { pdfFileId: null } });
          if (document.pdfFileId) await tx.storedFile.delete({ where: { id: document.pdfFileId } });
          await audit(tx, {
            userId: user.id,
            action: 'edit_content',
            resource: 'document',
            resourceId: id,
            ip: req.ip,
          });
        });
      } catch (error) {
        await rm(join(storageDir, path), { force: true });
        throw error;
      }
      await rm(join(storageDir, oldPath), { force: true });
      if (document.pdfFile) await rm(join(storageDir, document.pdfFile.path), { force: true });
      res.json({ LastModifiedTime: new Date().toISOString() });
    },
  );

  return router;
}
