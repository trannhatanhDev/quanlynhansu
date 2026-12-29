/**
 * Soạn thảo file Word ngay trên web bằng ONLYOFFICE Document Server (chạy trong Docker).
 *
 * - Trình soạn thảo đọc file và gửi bản đã sửa về API bằng các địa chỉ có mã truy cập ngắn hạn
 *   (ký HMAC bằng khóa suy ra từ khóa chung, gắn với một văn bản và một người dùng).
 * - Mọi cấu hình, lệnh và callback giữa API và Document Server đều ký JWT (HS256) bằng khóa
 *   chung trong `.env`; callback không có chữ ký hợp lệ bị từ chối.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { sameOfficeContent } from '../../documents/same-content.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { idParam, type Actor, type AppContext } from '../../lib/context.js';
import { loadFile, saveFile } from '../../storage/files.js';
import { loadUserActor } from '../auth/session.js';
import { assertDocumentEditable } from './document-access.js';

export interface EditorSettings {
  /** Địa chỉ API (qua nginx của web) mà Document Server dùng để lấy file, gửi callback. */
  baseUrl: string;
  /** Địa chỉ nội bộ của Document Server, API dùng để tải file đã sửa và gửi lệnh. */
  internalUrl: string;
  jwtSecret: string;
}

export const ACCESS_TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
/** Tối đa chờ Document Server lưu xong khi bấm Lưu. */
const SAVE_WAIT_MS = 30_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url');
const safeEqual = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* ---------- JWT HS256 (chữ ký với Document Server) ---------- */

export function signJwt(payload: object, secret: string): string {
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify(payload));
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

export function verifyJwt(token: unknown, secret: string): Record<string, unknown> | null {
  if (typeof token !== 'string') return null;
  const [head, body, sig] = token.split('.');
  if (!head || !body || !sig) return null;
  const expected = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8')) as { alg?: string };
    if (header.alg !== 'HS256') return null;
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/* ---------- Mã truy cập ngắn hạn trong địa chỉ file, callback ---------- */

/** Khoá ký mã truy cập, suy ra từ khoá chung nên không đổi khi API khởi động lại. */
const accessSecret = (jwtSecret: string) =>
  createHmac('sha256', jwtSecret).update('qlns-editor-access').digest('hex');

interface AccessClaims {
  documentId: number;
  userId: number;
  exp: number;
}

export function issueAccessToken(
  claims: Omit<AccessClaims, 'exp'>,
  jwtSecret: string,
  now = Date.now(),
): string {
  return signJwt({ ...claims, exp: now + ACCESS_TOKEN_TTL_MS }, accessSecret(jwtSecret));
}

function readAccessToken(
  token: unknown,
  documentId: number,
  jwtSecret: string,
  now = Date.now(),
): AccessClaims {
  const payload = verifyJwt(token, accessSecret(jwtSecret)) as AccessClaims | null;
  if (!payload || payload.documentId !== documentId || payload.exp < now) {
    throw new AppError(401, 'INVALID_TOKEN', 'Mã truy cập trình soạn thảo không hợp lệ.');
  }
  return payload;
}

/* ---------- Phiên soạn thảo đang mở ---------- */

const waiters = new Map<number, Set<() => void>>();

/**
 * Khóa phiên của văn bản đang mở; giữ nguyên đến khi Document Server báo đã lưu và đóng. Lưu trong
 * CSDL để API khởi động lại giữa chừng thì người mở sau vẫn vào đúng phiên đang sửa.
 */
export async function sessionKey(prisma: PrismaClient, documentId: number): Promise<string> {
  // Hai người mở cùng lúc: chỉ một người đặt được khóa, cả hai đọc lại cùng một khóa.
  await prisma.document.updateMany({
    where: { id: documentId, editorKey: null },
    data: { editorKey: `${documentId}-${randomBytes(8).toString('hex')}` },
  });
  const row = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  return row.editorKey!;
}

/** Phiên đã đóng: lần mở sau dùng khóa mới. Callback muộn của phiên cũ không xoá khóa của phiên mới. */
async function endSession(prisma: PrismaClient, documentId: number, key: unknown) {
  await prisma.document.updateMany({
    where: { id: documentId, ...(typeof key === 'string' && { editorKey: key }) },
    data: { editorKey: null },
  });
}

const wake = (documentId: number) => {
  for (const resolve of waiters.get(documentId) ?? []) resolve();
  waiters.delete(documentId);
};

/** Chờ callback lưu của Document Server; trả false nếu quá hạn. */
function waitForSave(documentId: number): Promise<boolean> {
  return new Promise((resolve) => {
    const set = waiters.get(documentId) ?? new Set();
    waiters.set(documentId, set);
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      set.delete(done);
      resolve(false);
    }, SAVE_WAIT_MS);
    set.add(done);
  });
}

/** Bảo Document Server lưu ngay bản đang sửa (không đóng phiên) và chờ ghi xong. */
export async function forceSave(
  prisma: PrismaClient,
  editor: EditorSettings,
  documentId: number,
): Promise<void> {
  const document = await prisma.document.findUnique({ where: { id: documentId } });
  const key = document?.editorKey;
  if (!key) return; // chưa có phiên soạn thảo nào để lưu
  const command = { c: 'forcesave', key };
  const pending = waitForSave(documentId);
  let result: { error?: number };
  try {
    const response = await fetch(`${editor.internalUrl}/coauthoring/CommandService.ashx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${signJwt({ payload: command }, editor.jwtSecret)}`,
      },
      body: JSON.stringify({ ...command, token: signJwt(command, editor.jwtSecret) }),
      signal: AbortSignal.timeout(15_000),
    });
    result = (await response.json()) as { error?: number };
  } catch (error) {
    console.error('Gửi lệnh lưu tới Document Server thất bại:', error);
    throw new AppError(502, 'EDITOR_UNREACHABLE', 'Không liên lạc được trình soạn thảo.');
  }
  // 4: không có thay đổi nào cần lưu; 1: phiên đã đóng và đã được lưu.
  if (result.error === 4 || result.error === 1) {
    waiters.delete(documentId);
    return;
  }
  if (result.error !== 0) {
    throw new AppError(502, 'EDITOR_SAVE_FAILED', 'Trình soạn thảo không lưu được văn bản.');
  }
  if (!(await pending)) {
    throw new AppError(504, 'EDITOR_SAVE_TIMEOUT', 'Trình soạn thảo lưu quá lâu. Hãy thử lại.');
  }
}

/**
 * Trước khi khóa bước: ghi nốt các văn bản của bước còn đang mở trong trình soạn thảo, vì sau
 * khi khóa bản sửa gửi về bị từ chối. Không lưu được thì vẫn cho hoàn thành bước.
 */
export async function flushStepEditors(
  { prisma, editor }: AppContext,
  caseId: number,
  stepNo: number,
): Promise<void> {
  if (!editor) return;
  const documents = await prisma.document.findMany({
    where: { editorKey: { not: null }, caseId, stepNo, deletedAt: null },
    select: { id: true },
  });
  await Promise.all(
    documents.map((d) =>
      forceSave(prisma, editor, d.id).catch((error) =>
        console.error(`Không lưu được văn bản ${d.id} trước khi hoàn thành bước:`, error),
      ),
    ),
  );
}

/* ---------- Đường dẫn cho Document Server ---------- */

export function editorRoutes({ prisma, storageDir, editor }: AppContext): Router {
  const router = Router();

  const load = async (documentId: number, token: unknown) => {
    if (!editor) throw new AppError(503, 'EDITOR_DISABLED', 'Chưa bật trình soạn thảo Word.');
    const claims = readAccessToken(token, documentId, editor.jwtSecret);
    const document = await prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      include: { file: true, pdfFile: true, appointment: true },
    });
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    return { claims, document };
  };

  router.get('/files/:id/contents', async (req, res) => {
    const { document } = await load(idParam(req.params.id), req.query.token);
    res.type('application/octet-stream').send(await loadFile(storageDir, document.file.path));
  });

  /** Tải bản đã sửa từ Document Server (địa chỉ chỉ dùng phần đường dẫn, máy chủ cố định). */
  async function download(url: unknown): Promise<Buffer> {
    if (typeof url !== 'string' || !editor) throw new Error('Thiếu địa chỉ file');
    const target = new URL(url);
    const path = target.pathname.replace(/^\/onlyoffice(?=\/)/, '') + target.search;
    const response = await fetch(`${editor.internalUrl}${path}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Tải file thất bại: ${response.status}`);
    const content = Buffer.from(await response.arrayBuffer());
    if (content.length > MAX_FILE_BYTES) throw new Error('File quá lớn');
    // File Word, Excel là gói zip (PK).
    if (content.length < 4 || content.subarray(0, 2).toString() !== 'PK') {
      throw new Error('Nội dung không phải file Word, Excel');
    }
    return content;
  }

  /**
   * Ghi đè file của văn bản bằng bản vừa sửa; bản PDF/A cũ không còn khớp nên bị xoá. Khi đóng
   * phiên, Document Server gửi lại cả bản đã lưu trước đó: nội dung y hệt thì giữ nguyên PDF/A.
   */
  async function replaceContent(
    document: NonNullable<Awaited<ReturnType<typeof load>>['document']>,
    actor: Actor,
    content: Buffer,
  ) {
    if (sameOfficeContent(await loadFile(storageDir, document.file.path), content)) return;
    const extension = document.file.path.endsWith('.xlsx') ? 'xlsx' : 'docx';
    const path = await saveFile(storageDir, 'generated', extension, content);
    try {
      await prisma.$transaction(async (tx) => {
        // Kiểm tra lại lúc ghi: phiên mở trước đó không được sửa bước đã khóa.
        await assertDocumentEditable(tx, actor, document);
        await tx.storedFile.update({
          where: { id: document.fileId },
          data: { path, size: content.length },
        });
        await tx.document.update({ where: { id: document.id }, data: { pdfFileId: null } });
        if (document.pdfFileId) {
          await tx.storedFile.delete({ where: { id: document.pdfFileId } });
        }
        await audit(tx, {
          userId: actor.userId,
          action: 'edit_content',
          resource: 'document',
          resourceId: document.id,
          ip: actor.ip,
        });
      });
    } catch (error) {
      await rm(join(storageDir, path), { force: true });
      throw error;
    }
    await rm(join(storageDir, document.file.path), { force: true });
    if (document.pdfFile) await rm(join(storageDir, document.pdfFile.path), { force: true });
  }

  router.post('/files/:id/callback', async (req, res) => {
    const id = idParam(req.params.id);
    const { claims, document } = await load(id, req.query.token);
    if (!editor) throw new AppError(503, 'EDITOR_DISABLED', 'Chưa bật trình soạn thảo Word.');
    // Document Server ký callback: trong thân (token) hoặc ở tiêu đề Authorization.
    const header = req.get('authorization')?.replace(/^Bearer\s+/i, '');
    const signed = verifyJwt((req.body as { token?: unknown })?.token ?? header, editor.jwtSecret);
    if (!signed) throw new AppError(403, 'INVALID_SIGNATURE', 'Chữ ký callback không hợp lệ.');
    const data = (signed.payload ?? signed) as { status?: number; url?: unknown; key?: unknown };
    try {
      // 2: mọi người đã đóng, có bản cần lưu; 6: lưu theo yêu cầu (phiên vẫn mở).
      if (data.status === 2 || data.status === 6) {
        const actor = await loadUserActor(prisma, claims.userId, req.ip);
        if (!actor || actor.mustChangePassword) {
          throw new AppError(403, 'FORBIDDEN', 'Tài khoản không còn được sửa văn bản.');
        }
        await replaceContent(document, actor, await download(data.url));
      }
    } catch (error) {
      // Bước đã khóa hoặc quyền đã thu hồi: giữ nguyên file, ghi nhật ký để tra được.
      if (error instanceof AppError) {
        await audit(prisma, {
          userId: claims.userId,
          action: 'edit_rejected',
          resource: 'document',
          resourceId: id,
          detail: { code: error.code },
          ip: req.ip,
        });
        // Phiên đã đóng thì lần mở sau phải đọc lại file đang lưu, không dùng bản bị từ chối.
        if (data.status === 2) await endSession(prisma, id, data.key);
        res.json({ error: 1 });
        return;
      }
      console.error('Lưu văn bản từ trình soạn thảo thất bại:', error);
      res.json({ error: 1 });
      return;
    }
    // 2, 4: phiên đã đóng (có hoặc không có thay đổi); lần mở sau dùng khóa mới.
    if (data.status === 2 || data.status === 4) await endSession(prisma, id, data.key);
    if (data.status === 2 || data.status === 4 || data.status === 6) wake(id);
    res.json({ error: 0 });
  });

  return router;
}
