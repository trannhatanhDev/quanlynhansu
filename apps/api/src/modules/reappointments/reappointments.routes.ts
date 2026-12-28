import {
  DECISION_STEP,
  completeCaseSchema,
  completeStepSchema,
  dossierEntrySchema,
  newCaseQuerySchema,
  newCaseTargetSchema,
  openNewCaseSchema,
  openCaseSchema,
  reappointmentQuerySchema,
  reasonSchema,
  newTermSchema,
  stepInputSchema,
  STEP_PART_CODES,
  stepOutputSchema,
  stepPartSchema,
  stopCaseSchema,
  suspensionSchema,
} from '@qlns/shared';
import { z } from 'zod';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router, type Request } from 'express';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type Actor, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { saveFile } from '../../storage/files.js';
import { assertAttachable, assertEditable } from '../../workflow/reappointment.js';
import { flushStepEditors } from '../documents/editor.js';
import { detectFileType } from '../files/file-type.js';
import { receiveFiles } from '../files/upload.js';
import { findViewable } from '../persons/persons.service.js';
import * as service from './reappointments.service.js';

export function reappointmentRoutes(context: AppContext): Router {
  const { prisma, storageDir } = context;
  const router = Router();
  const view = requirePermission('reappointment:view');
  const process = requirePermission('reappointment:process');
  const reopen = requirePermission('reappointment:reopen');
  const ids = (req: Request) => ({
    caseId: idParam(req.params.caseId),
    stepNo: idParam(req.params.stepNo),
  });

  router.get('/', view, async (req, res) => {
    const query = reappointmentQuerySchema.parse(req.query);
    res.json(await service.listAppointments(prisma, actorOf(req), query));
  });

  router.get('/new', view, async (req, res) => {
    const query = newCaseQuerySchema.parse(req.query);
    res.json(await service.listNewCases(prisma, actorOf(req), query));
  });

  router.post('/new/check', process, async (req, res) => {
    const target = newCaseTargetSchema.parse(req.body);
    res.json(await service.newCaseEligibility(prisma, actorOf(req), target));
  });

  router.post('/new', process, async (req, res) => {
    const input = openNewCaseSchema.parse(req.body);
    const appointmentId = await service.openNewCase(prisma, actorOf(req), input);
    res.status(201).json({ appointmentId });
  });

  router.get('/appointments/:id', view, async (req, res) => {
    res.json(await service.getDetail(prisma, actorOf(req), idParam(req.params.id)));
  });

  router.post('/appointments/:id/open', process, async (req, res) => {
    const { note } = openCaseSchema.parse(req.body);
    const id = await service.openCase(prisma, actorOf(req), idParam(req.params.id), note);
    res.status(201).json({ id });
  });

  router.post('/appointments/:id/suspensions', process, async (req, res) => {
    const input = suspensionSchema.parse(req.body);
    await service.addSuspension(prisma, actorOf(req), idParam(req.params.id), input);
    res.status(201).end();
  });

  router.put('/suspensions/:id', process, async (req, res) => {
    const input = suspensionSchema.parse(req.body);
    await service.updateSuspension(prisma, actorOf(req), idParam(req.params.id), input);
    res.status(204).end();
  });

  const stepPath = '/cases/:caseId/steps/:stepNo';

  router.put(`${stepPath}/input`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    const input = stepInputSchema.parse(req.body);
    await service.saveStepInput(prisma, actorOf(req), caseId, stepNo, input);
    res.status(204).end();
  });

  router.delete(`${stepPath}/input`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    await service.deleteStepInput(prisma, actorOf(req), caseId, stepNo);
    res.status(204).end();
  });

  router.put('/cases/:caseId/new-term', process, async (req, res) => {
    const input = newTermSchema.parse(req.body);
    await service.saveNewTerm(prisma, actorOf(req), idParam(req.params.caseId), input);
    res.status(204).end();
  });

  router.put('/cases/:caseId/dossier/:itemId', process, async (req, res) => {
    const input = dossierEntrySchema.parse(req.body);
    const itemId = idParam(req.params.itemId);
    await service.saveDossier(prisma, actorOf(req), idParam(req.params.caseId), itemId, input);
    res.status(204).end();
  });

  router.put(`${stepPath}/parts/:part`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    const part = z.enum(STEP_PART_CODES).parse(req.params.part);
    const input = stepPartSchema.parse(req.body);
    await service.setStepPart(prisma, actorOf(req), caseId, stepNo, part, input);
    res.status(204).end();
  });

  router.put(`${stepPath}/output`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    const output = stepOutputSchema.parse(req.body);
    await service.issueStep(prisma, actorOf(req), caseId, stepNo, output);
    res.status(204).end();
  });

  router.post(`${stepPath}/complete`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    const confirmation = completeStepSchema.parse(req.body);
    await editableStep(actorOf(req), caseId, stepNo);
    await flushStepEditors(context, caseId, stepNo);
    await service.completeStep(prisma, actorOf(req), caseId, stepNo, confirmation);
    res.status(204).end();
  });

  router.post(`${stepPath}/reviewed`, process, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    await service.markReviewed(prisma, actorOf(req), caseId, stepNo);
    res.status(204).end();
  });

  router.post(`${stepPath}/reopen`, reopen, async (req, res) => {
    const { caseId, stepNo } = ids(req);
    const { reason } = reasonSchema.parse(req.body);
    await service.reopenStep(prisma, actorOf(req), caseId, stepNo, reason);
    res.status(204).end();
  });

  router.post('/cases/:caseId/complete', process, async (req, res) => {
    const input = completeCaseSchema.parse(req.body);
    const caseId = idParam(req.params.caseId);
    await editableStep(actorOf(req), caseId, DECISION_STEP);
    await flushStepEditors(context, caseId, DECISION_STEP);
    await service.completeCase(prisma, actorOf(req), caseId, input);
    res.status(204).end();
  });

  router.post('/cases/:caseId/stop', reopen, async (req, res) => {
    const { mode, reason } = stopCaseSchema.parse(req.body);
    await service.stopCase(prisma, actorOf(req), idParam(req.params.caseId), mode, reason);
    res.status(204).end();
  });

  router.post('/cases/:caseId/resume', reopen, async (req, res) => {
    const { reason } = reasonSchema.parse(req.body);
    await service.resumeCase(prisma, actorOf(req), idParam(req.params.caseId), reason);
    res.status(204).end();
  });

  /** Kiểm tra bước còn thao tác được trước khi nhận file. */
  const editableStep = (actor: Actor, caseId: number, stepNo: number) =>
    prisma.$transaction(async (tx) => {
      const { row, states, stepId } = await service.loadCase(tx, actor, caseId);
      const state = assertEditable(row.status, states, stepNo);
      return { state, stepId: stepId(stepNo) };
    });

  const attachableStep = (actor: Actor, caseId: number, stepNo: number) =>
    prisma.$transaction(async (tx) => {
      const { row, states } = await service.loadCase(tx, actor, caseId);
      assertAttachable(row.status, states, stepNo);
    });

  router.post(
    `${stepPath}/files`,
    process,
    async (req, _res, next) => {
      const { caseId, stepNo } = ids(req);
      await attachableStep(actorOf(req), caseId, stepNo);
      next();
    },
    receiveFiles,
    async (req, res) => {
      const actor = actorOf(req);
      const { caseId, stepNo } = ids(req);
      const uploads = (req.files ?? []) as Express.Multer.File[];
      if (uploads.length === 0) throw new AppError(400, 'NO_FILE', 'Chưa chọn file.');
      const checked = uploads.map((file) => ({
        file,
        ...detectFileType(file.originalname, file.buffer),
      }));

      const saved: { path: string; file: Express.Multer.File; mime: string }[] = [];
      try {
        for (const { file, extension, mime } of checked) {
          const path = await saveFile(storageDir, 'attachments', extension, file.buffer);
          saved.push({ path, file, mime });
        }
        await prisma.$transaction(async (tx) => {
          const { row, states, stepId } = await service.loadCase(tx, actor, caseId);
          const state = assertAttachable(row.status, states, stepNo);
          for (const { path, file, mime } of saved) {
            const stored = await tx.storedFile.create({
              data: {
                ownerType: 'CASE_STEP',
                ownerId: stepId(stepNo),
                originalName: file.originalname.slice(-255),
                path,
                mime,
                size: file.size,
                uploadedById: actor.userId,
              },
            });
            await audit(tx, {
              userId: actor.userId,
              action: 'upload',
              resource: 'file',
              resourceId: stored.id,
              detail: { caseId, stepNo },
              ip: actor.ip,
            });
          }
          await service.touchStep(tx, stepId(stepNo), state);
        });
      } catch (error) {
        await Promise.all(saved.map((s) => rm(join(storageDir, s.path), { force: true })));
        throw error;
      }
      res.status(201).json({ count: saved.length });
    },
  );

  // Bản đã ký của văn bản đầu vào: một file, tải lên lại thì thay file cũ.
  router.post(
    `${stepPath}/input/file`,
    process,
    async (req, _res, next) => {
      const { caseId, stepNo } = ids(req);
      await editableStep(actorOf(req), caseId, stepNo);
      next();
    },
    receiveFiles,
    async (req, res) => {
      const actor = actorOf(req);
      const { caseId, stepNo } = ids(req);
      const upload = ((req.files ?? []) as Express.Multer.File[])[0];
      if (!upload) throw new AppError(400, 'NO_FILE', 'Chưa chọn file.');
      const { extension, mime } = detectFileType(upload.originalname, upload.buffer);
      const path = await saveFile(storageDir, 'attachments', extension, upload.buffer);
      try {
        await prisma.$transaction(async (tx) => {
          const { row, states, stepId } = await service.loadCase(tx, actor, caseId);
          const state = assertEditable(row.status, states, stepNo);
          const doc = await tx.externalDoc.findFirst({
            where: { caseStepId: stepId(stepNo), kind: 'INPUT', deletedAt: null },
          });
          if (!doc) {
            throw new AppError(
              409,
              'NO_INPUT',
              'Hãy lưu số, ngày văn bản đầu vào trước khi tải file.',
            );
          }
          const stored = await tx.storedFile.create({
            data: {
              ownerType: 'EXTERNAL_DOC',
              ownerId: doc.id,
              originalName: upload.originalname.slice(-255),
              path,
              mime,
              size: upload.size,
              uploadedById: actor.userId,
            },
          });
          if (doc.fileId) {
            await tx.storedFile.update({
              where: { id: doc.fileId },
              data: { deletedAt: new Date() },
            });
          }
          await tx.externalDoc.update({ where: { id: doc.id }, data: { fileId: stored.id } });
          await service.touchStep(tx, stepId(stepNo), state);
          await audit(tx, {
            userId: actor.userId,
            action: 'upload_input',
            resource: 'file',
            resourceId: stored.id,
            detail: { caseId, stepNo },
            ip: actor.ip,
          });
        });
      } catch (error) {
        await rm(join(storageDir, path), { force: true });
        throw error;
      }
      res.status(201).end();
    },
  );

  const inputFileOf = async (actor: Actor, caseId: number, stepNo: number) => {
    const step = await prisma.caseStep.findFirst({
      where: { caseId, stepNo, case: { deletedAt: null } },
      include: { case: { include: { appointment: true } } },
    });
    if (!step) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy bước.');
    await findViewable(prisma, actor, step.case.appointment.personId);
    const doc = await prisma.externalDoc.findFirst({
      where: { caseStepId: step.id, kind: 'INPUT', deletedAt: null },
      include: { file: true },
    });
    if (!doc?.file || doc.file.deletedAt) throw new AppError(404, 'NOT_FOUND', 'Chưa có file.');
    return { doc, file: doc.file };
  };

  router.get(
    `${stepPath}/input/file`,
    view,
    requirePermission('file:export'),
    async (req, res, next) => {
      const actor = actorOf(req);
      const { caseId, stepNo } = ids(req);
      const { file } = await inputFileOf(actor, caseId, stepNo);
      await audit(prisma, {
        userId: actor.userId,
        action: req.query.inline === '1' ? 'preview' : 'download',
        resource: 'file',
        resourceId: file.id,
        detail: { caseId, stepNo },
        ip: actor.ip,
      });
      res.download(join(storageDir, file.path), file.originalName, (error) => {
        if (error && !res.headersSent) next(error);
      });
    },
  );

  router.delete(`${stepPath}/input/file`, process, async (req, res) => {
    const actor = actorOf(req);
    const { caseId, stepNo } = ids(req);
    await editableStep(actor, caseId, stepNo);
    const { doc, file } = await inputFileOf(actor, caseId, stepNo);
    await prisma.$transaction([
      prisma.storedFile.update({ where: { id: file.id }, data: { deletedAt: new Date() } }),
      prisma.externalDoc.update({ where: { id: doc.id }, data: { fileId: null } }),
    ]);
    await audit(prisma, {
      userId: actor.userId,
      action: 'delete',
      resource: 'file',
      resourceId: file.id,
      detail: { caseId, stepNo },
      ip: actor.ip,
    });
    res.status(204).end();
  });

  const findStepFile = async (actor: Actor, id: number) => {
    const file = await prisma.storedFile.findFirst({
      where: { id, ownerType: 'CASE_STEP', deletedAt: null },
    });
    const step =
      file &&
      (await prisma.caseStep.findUnique({
        where: { id: file.ownerId },
        include: { case: { include: { appointment: true } } },
      }));
    if (!file || !step) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy file.');
    await findViewable(prisma, actor, step.case.appointment.personId);
    return { file, step };
  };

  router.get('/files/:id', view, requirePermission('file:export'), async (req, res, next) => {
    const actor = actorOf(req);
    const { file, step } = await findStepFile(actor, idParam(req.params.id));
    await audit(prisma, {
      userId: actor.userId,
      action: req.query.inline === '1' ? 'preview' : 'download',
      resource: 'file',
      resourceId: file.id,
      detail: { caseId: step.caseId },
      ip: actor.ip,
    });
    res.download(join(storageDir, file.path), file.originalName, (error) => {
      if (error && !res.headersSent) next(error);
    });
  });

  router.delete('/files/:id', process, async (req, res) => {
    const actor = actorOf(req);
    const { file, step } = await findStepFile(actor, idParam(req.params.id));
    await editableStep(actor, step.caseId, step.stepNo);
    await prisma.storedFile.update({ where: { id: file.id }, data: { deletedAt: new Date() } });
    await audit(prisma, {
      userId: actor.userId,
      action: 'delete',
      resource: 'file',
      resourceId: file.id,
      detail: { caseId: step.caseId, stepNo: step.stepNo },
      ip: actor.ip,
    });
    res.status(204).end();
  });

  return router;
}
