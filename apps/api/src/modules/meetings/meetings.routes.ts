import { meetingSchema, meetingTypeSchema, voteSchema, type MeetingTypeDto } from '@qlns/shared';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import * as service from './meetings.service.js';

const typeSelect = {
  id: true,
  code: true,
  name: true,
  ratioBase: true,
  sortOrder: true,
  active: true,
} as const;

export function meetingTypeRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('catalog:manage');
  const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy loại hội nghị.');
  const assertCodeFree = async (code: string, id?: number) => {
    const clash = await prisma.meetingType.findFirst({
      where: { code, ...(id && { id: { not: id } }) },
    });
    if (clash) throw new AppError(409, 'DUPLICATE', 'Mã loại hội nghị đã tồn tại.');
  };

  router.get('/', async (_req, res) => {
    const rows = await prisma.meetingType.findMany({
      where: { deletedAt: null },
      select: typeSelect,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    res.json(rows satisfies MeetingTypeDto[]);
  });

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = meetingTypeSchema.parse(req.body);
    await assertCodeFree(data.code);
    const row = await prisma.meetingType.create({ data, select: typeSelect });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'meeting_type',
      resourceId: row.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(row);
  });

  // Không có xoá: loại hội nghị không dùng nữa thì ngừng sử dụng.
  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = meetingTypeSchema.parse(req.body);
    if (!(await prisma.meetingType.findFirst({ where: { id, deletedAt: null } }))) throw notFound();
    await assertCodeFree(data.code, id);
    const row = await prisma.meetingType.update({ where: { id }, data, select: typeSelect });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'meeting_type',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(row);
  });

  return router;
}

const createSchema = meetingSchema.extend({ caseId: z.number().int().positive() });

export function meetingRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const view = requirePermission('reappointment:view');
  const process = requirePermission('reappointment:process');

  router.get('/', view, async (req, res) => {
    res.json(await service.listForCase(prisma, actorOf(req), idParam(req.query.caseId)));
  });

  router.get('/export', view, requirePermission('file:export'), async (req, res) => {
    const { buffer, fileName } = await service.exportMeetings(
      prisma,
      actorOf(req),
      idParam(req.query.caseId),
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
    res.send(buffer);
  });

  router.post('/', process, async (req, res) => {
    const { caseId, ...input } = createSchema.parse(req.body);
    const id = await service.createMeeting(
      prisma,
      actorOf(req),
      caseId,
      meetingSchema.parse(input),
    );
    res.status(201).json({ id });
  });

  router.put('/:id', process, async (req, res) => {
    await service.updateMeeting(
      prisma,
      actorOf(req),
      idParam(req.params.id),
      meetingSchema.parse(req.body),
    );
    res.status(204).end();
  });

  router.delete('/:id', process, async (req, res) => {
    await service.deleteMeeting(prisma, actorOf(req), idParam(req.params.id));
    res.status(204).end();
  });

  router.put('/:id/vote', process, async (req, res) => {
    await service.saveVote(
      prisma,
      actorOf(req),
      idParam(req.params.id),
      voteSchema.parse(req.body),
    );
    res.status(204).end();
  });

  router.delete('/:id/vote', process, async (req, res) => {
    await service.clearVote(prisma, actorOf(req), idParam(req.params.id));
    res.status(204).end();
  });

  return router;
}
