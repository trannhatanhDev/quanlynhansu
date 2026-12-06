import {
  FIELD_DICTIONARY,
  createDocumentSchema,
  signerSchema,
  type DocumentDto,
  type DocumentFormDto,
  type SignerSetting,
} from '@qlns/shared';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { renderDocx } from '../../documents/docx.js';
import { formatValues } from '../../documents/values.js';
import { renderXlsx } from '../../documents/xlsx.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type Actor, type AppContext } from '../../lib/context.js';
import { toDateOrNull, toIso, toIsoOrNull } from '../../lib/date.js';
import { requirePermission } from '../../middleware/auth.js';
import { loadFile, saveFile } from '../../storage/files.js';
import { assertEditable } from '../../workflow/reappointment.js';
import { findEditable, findViewable } from '../persons/persons.service.js';
import { loadCase, touchStep } from '../reappointments/reappointments.service.js';
import { OFFICE_MIME, fieldsOf } from '../templates/templates.routes.js';

export const SIGNER_KEY = 'document.signer';

export function documentRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router();
  const create = requirePermission('reappointment:process');
  const view = requirePermission('reappointment:view', 'person:view');

  const signer = async (): Promise<SignerSetting> => {
    const row = await prisma.setting.findUnique({ where: { key: SIGNER_KEY } });
    const parsed = signerSchema.safeParse(row?.value);
    return parsed.success ? parsed.data : { name: '', title: '' };
  };

  /** Lần bổ nhiệm, mẫu đang dùng và quyền sửa hồ sơ của người tạo. */
  async function source(actor: Actor, appointmentId: number, templateId: number) {
    const appointment = await prisma.appointment.findFirst({
      where: { id: appointmentId, deletedAt: null },
      include: { position: true, unit: true },
    });
    if (!appointment) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy lần bổ nhiệm.');
    const person = await findEditable(prisma, actor, appointment.personId);
    const template = await prisma.template.findFirst({
      where: { id: templateId, deletedAt: null, active: true },
      include: {
        versions: {
          where: { deletedAt: null },
          include: { file: true },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
    });
    const version = template?.versions[0];
    if (!template || !version) {
      throw new AppError(409, 'NO_TEMPLATE', 'Mẫu chưa có file hoặc đã ngừng sử dụng.');
    }
    // Ô ký hiệu luôn có trên form, kể cả khi mẫu không dùng {ky_hieu_van_ban}.
    const fields = fieldsOf(version.placeholders);
    if (!fields.some((f) => f.name === 'ky_hieu_van_ban' && f.list === null)) {
      const after = fields.findIndex((f) => f.name === 'so_van_ban' && f.list === null);
      fields.splice(after < 0 ? fields.length : after + 1, 0, {
        ...FIELD_DICTIONARY.ky_hieu_van_ban,
        name: 'ky_hieu_van_ban',
        known: true,
        list: null,
      });
    }
    return { appointment, person, template, version, fields };
  }

  /** Tạo từ quy trình: đúng lần bổ nhiệm, bước còn thao tác được, mẫu thuộc bước đó. */
  async function caseContext(
    db: Prisma.TransactionClient,
    actor: Actor,
    target: { caseId: number; stepNo: number; appointmentId: number; templateStep: number | null },
  ) {
    const { row, states, stepId } = await loadCase(db, actor, target.caseId);
    if (row.appointmentId !== target.appointmentId) {
      throw new AppError(400, 'CASE_MISMATCH', 'Quy trình không thuộc lần bổ nhiệm này.');
    }
    if (target.templateStep !== null && target.templateStep !== target.stepNo) {
      throw new AppError(400, 'TEMPLATE_STEP', 'Mẫu không dùng cho bước này.');
    }
    return {
      state: assertEditable(row.status, states, target.stepNo),
      stepId: stepId(target.stepNo),
    };
  }

  router.get('/form', create, async (req, res) => {
    const actor = actorOf(req);
    const { appointment, person, template, version, fields } = await source(
      actor,
      idParam(req.query.appointmentId),
      idParam(req.query.templateId),
    );
    // Số, ngày văn bản đã nhập ở bước được tự đưa vào form.
    let fromCase: Record<string, string> = {};
    if (req.query.caseId) {
      const { state } = await prisma.$transaction((tx) =>
        caseContext(tx, actor, {
          caseId: idParam(req.query.caseId),
          stepNo: idParam(req.query.stepNo),
          appointmentId: appointment.id,
          templateStep: template.stepNo,
        }),
      );
      fromCase = {
        so_van_ban_den: state.input.number ?? '',
        ky_hieu_van_ban_den: state.input.symbol ?? '',
        ngay_van_ban_den: state.input.date ?? '',
        so_van_ban: state.output.number ?? '',
        ky_hieu_van_ban: state.output.symbol ?? '',
        ngay_ky: state.output.date ?? '',
        ngay_thang_ky: state.output.date ?? '',
      };
    }
    const { name: signerName, title: signerTitle } = await signer();
    const known: Record<string, string> = {
      ho_ten: person.fullName,
      // Nam là Ông, Nữ là Bà; giới tính khác hoặc chưa ghi thì để trống cho người tạo chọn.
      ong_ba: person.gender === 'MALE' ? 'Ông' : person.gender === 'FEMALE' ? 'Bà' : '',
      ngay_sinh: toIsoOrNull(person.dob) ?? '',
      trinh_do: person.qualifications ?? '',
      chuc_vu: appointment.position.name,
      don_vi: appointment.unit.name,
      so_qd_cu: appointment.decisionNo,
      ky_hieu_qd_cu: appointment.decisionSymbol ?? '',
      ngay_qd_cu: toIso(appointment.decisionDate),
      tu_ngay: toIso(appointment.startDate),
      den_ngay: toIso(appointment.endDate),
      thoi_han: String(appointment.termYears).padStart(2, '0'),
      nguoi_ky: signerName,
      chuc_vu_nguoi_ky: signerTitle,
      ...fromCase,
    };
    const values = Object.fromEntries(
      fields.filter((f) => f.known).map((f) => [f.name, known[f.name] ?? '']),
    );
    const body: DocumentFormDto = {
      templateCode: template.code,
      templateName: template.name,
      version: version.version,
      format: version.format,
      fields,
      values,
    };
    res.json(body);
  });

  router.post('/', create, async (req, res) => {
    const actor = actorOf(req);
    const input = createDocumentSchema.parse(req.body);
    const { appointment, person, template, version, fields } = await source(
      actor,
      input.appointmentId,
      input.templateId,
    );
    for (const name of ['so_van_ban', 'ky_hieu_van_ban']) {
      if ((input.values[name]?.trim().length ?? 0) > 64) {
        throw new AppError(400, 'TOO_LONG', 'Số, ký hiệu văn bản tối đa 64 ký tự.');
      }
    }
    const data = formatValues(fields, input.values);
    const target = input.caseId
      ? {
          caseId: input.caseId,
          stepNo: input.stepNo ?? 0,
          appointmentId: appointment.id,
          templateStep: template.stepNo,
        }
      : null;
    if (target) await prisma.$transaction((tx) => caseContext(tx, actor, target));
    const content = await loadFile(storageDir, version.file.path);
    const output =
      version.format === 'DOCX'
        ? renderDocx(content, data)
        : await renderXlsx(
            content,
            data,
            new Set(fields.filter((f) => f.type === 'number').map((f) => f.name)),
          );

    const extension = version.format.toLowerCase();
    const safeName = person.fullName.replace(/[\\/:*?"<>|]+/g, ' ').trim();
    const path = await saveFile(storageDir, 'generated', extension, output);
    try {
      const document = await prisma.$transaction(async (tx) => {
        const file = await tx.storedFile.create({
          data: {
            ownerType: 'DOCUMENT',
            ownerId: 0,
            originalName: `${template.code} - ${safeName}.${extension}`.slice(-255),
            path,
            mime: OFFICE_MIME[version.format],
            size: output.length,
            uploadedById: actor.userId,
          },
        });
        if (target) {
          const { state, stepId } = await caseContext(tx, actor, target);
          await touchStep(tx, stepId, state);
        }
        const saved = await tx.document.create({
          data: {
            caseId: target?.caseId,
            appointmentId: appointment.id,
            templateVersionId: version.id,
            number: input.values.so_van_ban?.trim() || null,
            symbol: input.values.ky_hieu_van_ban?.trim() || null,
            date: toDateOrNull(input.values.ngay_ky || input.values.ngay_thang_ky || null),
            // Đủ để tái tạo cùng với phiên bản mẫu.
            dataSnapshot: {
              values: input.values,
              rendered: data,
              fields,
            } as unknown as Prisma.InputJsonValue,
            fileId: file.id,
            createdById: actor.userId,
          },
        });
        await tx.storedFile.update({ where: { id: file.id }, data: { ownerId: saved.id } });
        await audit(tx, {
          userId: actor.userId,
          action: 'create',
          resource: 'document',
          resourceId: saved.id,
          detail: {
            template: template.code,
            version: version.version,
            personId: person.id,
            caseId: target?.caseId,
            stepNo: target?.stepNo,
          },
          ip: actor.ip,
        });
        return saved;
      });
      res.status(201).json({ id: document.id });
    } catch (error) {
      await rm(join(storageDir, path), { force: true });
      throw error;
    }
  });

  router.get('/', view, async (req, res) => {
    const personId = idParam(req.query.personId);
    await findViewable(prisma, actorOf(req), personId);
    const documents = await prisma.document.findMany({
      where: { deletedAt: null, appointment: { personId } },
      include: { templateVersion: { include: { template: true } }, file: true, createdBy: true },
      orderBy: { id: 'desc' },
    });
    res.json(
      documents.map((d): DocumentDto => ({
        id: d.id,
        templateCode: d.templateVersion.template.code,
        templateName: d.templateVersion.template.name,
        version: d.templateVersion.version,
        number: d.number,
        symbol: d.symbol,
        date: toIsoOrNull(d.date),
        fileName: d.file.originalName,
        createdBy: d.createdBy.fullName,
        createdAt: d.createdAt.toISOString(),
      })),
    );
  });

  router.get('/:id/file', view, requirePermission('file:export'), async (req, res, next) => {
    const actor = actorOf(req);
    const document = await prisma.document.findFirst({
      where: { id: idParam(req.params.id), deletedAt: null },
      include: { file: true, appointment: true },
    });
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    await findViewable(prisma, actor, document.appointment.personId);
    await audit(prisma, {
      userId: actor.userId,
      action: 'download',
      resource: 'document',
      resourceId: document.id,
      ip: actor.ip,
    });
    res.download(join(storageDir, document.file.path), document.file.originalName, (error) => {
      if (error && !res.headersSent) next(error);
    });
  });

  return router;
}

export function signerRoutes({ prisma }: AppContext): Router {
  const router = Router();
  router.use(requirePermission('setting:manage'));

  router.get('/', async (_req, res) => {
    const row = await prisma.setting.findUnique({ where: { key: SIGNER_KEY } });
    res.json(row?.value ?? { name: '', title: '' });
  });

  router.put('/', async (req, res) => {
    const actor = actorOf(req);
    const value = signerSchema.parse(req.body);
    await prisma.setting.upsert({
      where: { key: SIGNER_KEY },
      update: { value },
      create: { key: SIGNER_KEY, value, description: 'Người ký mặc định của văn bản' },
    });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'setting',
      resourceId: SIGNER_KEY,
      detail: value,
      ip: actor.ip,
    });
    res.json(value);
  });

  return router;
}
