import {
  appointmentSchema,
  DEFAULT_RETIREMENT_ROADMAP,
  createPersonSchema,
  ratingEntrySchema,
  personQuerySchema,
  personSchema,
  suggestRetirementDate,
  type RetirementRoadmap,
} from '@qlns/shared';
import { Router, type Response } from 'express';
import { AppError } from '../../lib/app-error.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { receiveFiles } from '../files/upload.js';
import * as removal from './persons.delete.js';
import { buildTemplate, exportPersons, importPersons } from './persons.excel.js';
import * as service from './persons.service.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function sendXlsx(res: Response, filename: string, content: Buffer) {
  res.attachment(filename).type(XLSX_MIME).send(content);
}

export function personRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const view = requirePermission('person:view');
  const write = requirePermission('person:write');
  const deactivate = requirePermission('person:deactivate');
  const remove = requirePermission('person:delete');

  router.get('/', view, async (req, res) => {
    const query = personQuerySchema.parse(req.query);
    res.json(await service.listPersons(prisma, actorOf(req), query));
  });

  router.get('/export', view, requirePermission('file:export'), async (req, res) => {
    const query = personQuerySchema.parse(req.query);
    sendXlsx(res, 'ho-so-ca-nhan.xlsx', await exportPersons(prisma, actorOf(req), query));
  });

  router.get('/import-template', write, async (_req, res) => {
    sendXlsx(res, 'mau-nhap-ho-so.xlsx', await buildTemplate(prisma));
  });

  // ?commit=true để nhập thật, mặc định chỉ xem trước.
  router.post('/import', write, receiveFiles, async (req, res) => {
    const file = (req.files as Express.Multer.File[] | undefined)?.[0];
    if (!file) throw new AppError(400, 'NO_FILE', 'Chưa chọn file.');
    const commit = req.query.commit === 'true';
    res.json(await importPersons(prisma, actorOf(req), file.buffer, commit));
  });

  router.post('/', write, async (req, res) => {
    const { person, appointment, planning } = createPersonSchema.parse(req.body);
    res
      .status(201)
      .json(await service.createPerson(prisma, actorOf(req), person, appointment, planning));
  });

  // Gợi ý ngày nghỉ hưu theo lộ trình trong cấu hình (mặc định theo NĐ 135/2020/NĐ-CP).
  router.get('/retirement-date', write, async (req, res) => {
    const gender = ['MALE', 'FEMALE', 'OTHER'].includes(String(req.query.gender))
      ? (req.query.gender as 'MALE' | 'FEMALE' | 'OTHER')
      : null;
    const row = await prisma.setting.findUnique({ where: { key: 'retirement.age_roadmap' } });
    const roadmap = (row?.value ?? DEFAULT_RETIREMENT_ROADMAP) as RetirementRoadmap;
    res.json({ date: suggestRetirementDate(String(req.query.dob ?? ''), gender, roadmap) });
  });

  router.get('/:id', view, async (req, res) => {
    const actor = actorOf(req);
    const person = await service.findViewable(prisma, actor, idParam(req.params.id));
    res.json(service.toDetail(actor, person));
  });

  router.put('/:id', write, async (req, res) => {
    const input = personSchema.parse(req.body);
    res.json(await service.updatePerson(prisma, actorOf(req), idParam(req.params.id), input));
  });

  router.put('/:id/ratings', write, async (req, res) => {
    const entry = ratingEntrySchema.parse(req.body);
    res.json(await service.setRating(prisma, actorOf(req), idParam(req.params.id), entry));
  });

  router.delete('/:id/ratings/:year', write, async (req, res) => {
    res.json(
      await service.deleteRating(
        prisma,
        actorOf(req),
        idParam(req.params.id),
        idParam(req.params.year),
      ),
    );
  });

  router.post('/:id/deactivate', deactivate, async (req, res) => {
    await service.setDeactivated(prisma, actorOf(req), idParam(req.params.id), true);
    res.status(204).end();
  });

  router.post('/:id/reactivate', deactivate, async (req, res) => {
    await service.setDeactivated(prisma, actorOf(req), idParam(req.params.id), false);
    res.status(204).end();
  });

  // Xem trước những gì bị xoá kèm, để người dùng xác nhận.
  router.get('/:id/delete-preview', remove, async (req, res) => {
    res.json(await removal.previewDeletePerson(prisma, actorOf(req), idParam(req.params.id)));
  });

  router.delete('/:id', remove, async (req, res) => {
    await removal.deletePerson(prisma, actorOf(req), idParam(req.params.id));
    res.status(204).end();
  });

  router.get('/:id/appointments/:appointmentId/delete-preview', remove, async (req, res) => {
    res.json(
      await removal.previewDeleteAppointment(
        prisma,
        actorOf(req),
        idParam(req.params.id),
        idParam(req.params.appointmentId),
      ),
    );
  });

  router.delete('/:id/appointments/:appointmentId', remove, async (req, res) => {
    await removal.deleteAppointment(
      prisma,
      actorOf(req),
      idParam(req.params.id),
      idParam(req.params.appointmentId),
    );
    res.status(204).end();
  });

  router.post('/:id/appointments', write, async (req, res) => {
    const input = appointmentSchema.parse(req.body);
    res
      .status(201)
      .json(await service.createAppointment(prisma, actorOf(req), idParam(req.params.id), input));
  });

  router.put('/:id/appointments/:appointmentId', write, async (req, res) => {
    const input = appointmentSchema.parse(req.body);
    res.json(
      await service.updateAppointment(
        prisma,
        actorOf(req),
        idParam(req.params.id),
        idParam(req.params.appointmentId),
        input,
      ),
    );
  });

  return router;
}
