import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { FileDto } from '@qlns/shared';
import { Router, type Request } from 'express';
import type { FileOwnerType, Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type Actor, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { findEditable, findViewable } from '../persons/persons.service.js';
import { detectFileType } from './file-type.js';
import { receiveFiles } from './upload.js';

const include = { uploadedBy: { select: { fullName: true } } } satisfies Prisma.StoredFileInclude;

const toDto = (f: Prisma.StoredFileGetPayload<{ include: typeof include }>): FileDto => ({
  id: f.id,
  originalName: f.originalName,
  mime: f.mime,
  size: f.size,
  uploadedBy: f.uploadedBy?.fullName ?? null,
  createdAt: f.createdAt.toISOString(),
});

/** Minh chứng của hồ sơ cá nhân (P1). Loại chủ sở hữu khác được thêm ở giai đoạn sau. */
export function personFileRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router({ mergeParams: true });
  const owner = (personId: number) => ({
    ownerType: 'PERSON' as FileOwnerType,
    ownerId: personId,
    deletedAt: null,
  });
  const personId = (req: Request) => idParam(req.params.personId);

  router.get('/', requirePermission('person:view'), async (req, res) => {
    const id = personId(req);
    await findViewable(prisma, actorOf(req), id);
    const files = await prisma.storedFile.findMany({
      where: owner(id),
      include,
      orderBy: { createdAt: 'desc' },
    });
    res.json(files.map(toDto));
  });

  router.post(
    '/',
    requirePermission('person:write'),
    async (req, _res, next) => {
      await findEditable(prisma, actorOf(req), personId(req));
      next();
    },
    receiveFiles,
    async (req, res) => {
      const actor = actorOf(req);
      const id = personId(req);
      const uploads = (req.files ?? []) as Express.Multer.File[];
      if (uploads.length === 0) throw new AppError(400, 'NO_FILE', 'Chưa chọn file.');

      // Kiểm tra hết trước khi ghi để không lưu dở một phần.
      const checked = uploads.map((file) => ({
        file,
        ...detectFileType(file.originalname, file.buffer),
      }));
      const now = new Date();
      const folder = `attachments/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const written: string[] = [];
      try {
        const rows: Prisma.StoredFileUncheckedCreateInput[] = [];
        for (const { file, extension, mime } of checked) {
          // Tên trên đĩa do máy chủ sinh, không dùng tên người dùng gửi.
          const path = `${folder}/${randomUUID()}.${extension}`;
          const absolute = join(storageDir, path);
          await mkdir(dirname(absolute), { recursive: true });
          await writeFile(absolute, file.buffer, { flag: 'wx' });
          written.push(absolute);
          rows.push({
            ownerType: 'PERSON' as const,
            ownerId: id,
            originalName: file.originalname.slice(-255),
            path,
            mime,
            size: file.size,
            uploadedById: actor.userId,
          });
        }
        await prisma.$transaction(async (tx) => {
          for (const data of rows) {
            const saved = await tx.storedFile.create({ data });
            await audit(tx, {
              userId: actor.userId,
              action: 'upload',
              resource: 'file',
              resourceId: saved.id,
              detail: { personId: id },
              ip: actor.ip,
            });
          }
        });
      } catch (error) {
        await Promise.all(written.map((path) => rm(path, { force: true })));
        throw error;
      }
      res.status(201).json({ count: checked.length });
    },
  );

  return router;
}

export function fileRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router();

  const findFile = async (actor: Actor, id: number, forEdit: boolean) => {
    const file = await prisma.storedFile.findFirst({ where: { id, deletedAt: null } });
    if (!file || file.ownerType !== 'PERSON') {
      throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy file.');
    }
    await (forEdit ? findEditable : findViewable)(prisma, actor, file.ownerId);
    return file;
  };
  const log = (actor: Actor, action: string, id: number, personId: number) =>
    audit(prisma, {
      userId: actor.userId,
      action,
      resource: 'file',
      resourceId: id,
      detail: { personId },
      ip: actor.ip,
    });

  router.get('/:id', requirePermission('person:view', 'file:export'), async (req, res, next) => {
    const actor = actorOf(req);
    const file = await findFile(actor, idParam(req.params.id), false);
    await log(actor, 'download', file.id, file.ownerId);
    res.download(
      join(storageDir, file.path),
      file.originalName,
      { headers: { 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff' } },
      (error) => {
        if (error && !res.headersSent) next(error);
      },
    );
  });

  router.delete('/:id', requirePermission('person:write'), async (req, res) => {
    const actor = actorOf(req);
    const file = await findFile(actor, idParam(req.params.id), true);
    // Xoá mềm: file trên đĩa vẫn được giữ.
    await prisma.storedFile.update({ where: { id: file.id }, data: { deletedAt: new Date() } });
    await log(actor, 'delete', file.id, file.ownerId);
    res.status(204).end();
  });

  return router;
}
