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

/** Kiểm tra, ghi file lên đĩa và vào CSDL; lỗi thì dọn file đã ghi. */
export async function storeUploads(
  { prisma, storageDir }: AppContext,
  req: Request,
  ownerType: FileOwnerType,
  ownerId: number,
  personId: number,
): Promise<number> {
  const actor = actorOf(req);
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
        ownerType,
        ownerId,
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
          detail: { personId, ...(ownerType === 'APPOINTMENT' && { appointmentId: ownerId }) },
          ip: actor.ip,
        });
      }
    });
  } catch (error) {
    await Promise.all(written.map((path) => rm(path, { force: true })));
    throw error;
  }
  return checked.length;
}

/** Minh chứng của hồ sơ cá nhân (P1). Loại chủ sở hữu khác được thêm ở giai đoạn sau. */
export function personFileRoutes(ctx: AppContext): Router {
  const { prisma } = ctx;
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
      const id = personId(req);
      const count = await storeUploads(ctx, req, 'PERSON', id, id);
      res.status(201).json({ count });
    },
  );

  return router;
}

/** Minh chứng riêng của từng lần bổ nhiệm (hiện trên timeline). */
export function appointmentFileRoutes(ctx: AppContext): Router {
  const { prisma } = ctx;
  const router = Router({ mergeParams: true });
  const appointmentOf = async (req: Request) => {
    const appointment = await prisma.appointment.findFirst({
      where: { id: idParam(req.params.appointmentId), deletedAt: null },
    });
    if (!appointment) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy lần bổ nhiệm.');
    return appointment;
  };

  router.get('/', requirePermission('person:view'), async (req, res) => {
    const appointment = await appointmentOf(req);
    await findViewable(prisma, actorOf(req), appointment.personId);
    const files = await prisma.storedFile.findMany({
      where: { ownerType: 'APPOINTMENT', ownerId: appointment.id, deletedAt: null },
      include,
      orderBy: { createdAt: 'desc' },
    });
    res.json(files.map(toDto));
  });

  router.post(
    '/',
    requirePermission('person:write'),
    async (req, _res, next) => {
      const appointment = await appointmentOf(req);
      await findEditable(prisma, actorOf(req), appointment.personId);
      next();
    },
    receiveFiles,
    async (req, res) => {
      const appointment = await appointmentOf(req);
      const count = await storeUploads(
        ctx,
        req,
        'APPOINTMENT',
        appointment.id,
        appointment.personId,
      );
      res.status(201).json({ count });
    },
  );

  return router;
}

export function fileRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router();

  const findFile = async (actor: Actor, id: number, forEdit: boolean) => {
    const file = await prisma.storedFile.findFirst({ where: { id, deletedAt: null } });
    if (
      !file ||
      (file.ownerType !== 'PERSON' &&
        file.ownerType !== 'APPOINTMENT' &&
        file.ownerType !== 'PLANNING')
    ) {
      throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy file.');
    }
    // File của lần bổ nhiệm thuộc về người được bổ nhiệm.
    let personId = file.ownerId;
    if (file.ownerType === 'APPOINTMENT') {
      const appointment = await prisma.appointment.findFirst({
        where: { id: file.ownerId, deletedAt: null },
      });
      if (!appointment) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy file.');
      personId = appointment.personId;
    }
    if (forEdit && file.ownerType !== 'PLANNING' && !actor.permissions.has('person:write')) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    if (file.ownerType === 'PLANNING') {
      // File quy hoạch là dữ liệu nhạy cảm: cần quyền riêng về quy hoạch.
      const planning = await prisma.planning.findFirst({
        where: { id: file.ownerId, deletedAt: null },
      });
      if (!planning) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy file.');
      if (!actor.permissions.has(forEdit ? 'planning:write' : 'planning:view')) {
        throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
      }
      personId = planning.personId;
    }
    await (forEdit ? findEditable : findViewable)(prisma, actor, personId);
    return { ...file, personId };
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
    await log(actor, req.query.inline === '1' ? 'preview' : 'download', file.id, file.personId);
    res.download(
      join(storageDir, file.path),
      file.originalName,
      { headers: { 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff' } },
      (error) => {
        if (error && !res.headersSent) next(error);
      },
    );
  });

  router.delete('/:id', async (req, res) => {
    const { permissions } = actorOf(req);
    if (!permissions.has('person:write') && !permissions.has('planning:write')) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    const actor = actorOf(req);
    const file = await findFile(actor, idParam(req.params.id), true);
    // Xoá mềm: file trên đĩa vẫn được giữ.
    await prisma.storedFile.update({ where: { id: file.id }, data: { deletedAt: new Date() } });
    await log(actor, 'delete', file.id, file.personId);
    res.status(204).end();
  });

  return router;
}
