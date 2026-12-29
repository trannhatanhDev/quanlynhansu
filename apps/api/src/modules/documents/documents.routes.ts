import {
  FIELD_DICTIONARY,
  RATING_LABELS,
  type RatingCode,
  createDocumentSchema,
  INPUT_DOC_KEYS,
  suggestTermEnd,
  expandQualification,
  signerSchema,
  templateNeedsMeeting,
  type DocumentDto,
  type DocumentFormDto,
  type SignerSetting,
  type TemplateField,
  RATING_SLOTS,
  REAPPOINT_STEPS,
  isKnownField,
} from '@qlns/shared';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import { createLibreOfficeConverter } from '../../documents/pdf.js';
import { renderDocx, type RenderData } from '../../documents/docx.js';
import { formatValues } from '../../documents/values.js';
import { renderXlsx } from '../../documents/xlsx.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type Actor, type AppContext } from '../../lib/context.js';
import { toDateOrNull, todayIso, toIso, toIsoOrNull } from '../../lib/date.js';
import { requirePermission } from '../../middleware/auth.js';
import { loadFile, saveFile } from '../../storage/files.js';
import { assertEditable } from '../../workflow/reappointment.js';
import { findEditable, findViewable } from '../persons/persons.service.js';
import { loadMeetings } from '../meetings/meetings.data.js';
import { meetingRows, meetingValues, memberRows } from '../meetings/meetings.render.js';
import { loadCase, touchStep } from '../reappointments/reappointments.service.js';
import { OFFICE_MIME, fieldsOf } from '../templates/templates.routes.js';
import { assertDocumentEditable } from './document-access.js';
import { forceSave, issueAccessToken, sessionKey, signJwt } from './editor.js';

/** Nhiệm kỳ mới của bước 8: từ ngày = ngày quyết định; chưa nhập thì suy từ nhiệm kỳ hiện tại. */
function newTermValues(
  appointment: { termYears: number },
  decisionDate: string,
  term: { termYears: number | null; endDate: string | null; termLabel: string | null },
  retirementDate: string | null,
): Record<string, string> {
  const years = term.termYears ?? appointment.termYears;
  const end =
    term.endDate ?? (decisionDate ? suggestTermEnd(decisionDate, years, retirementDate) : '');
  const label =
    term.termLabel ?? (decisionDate && end ? `${decisionDate.slice(0, 4)}-${end.slice(0, 4)}` : '');
  return {
    tu_ngay_moi: decisionDate,
    den_ngay_moi: end,
    thoi_han_moi: String(years).padStart(2, '0'),
    nhiem_ky_moi: label,
  };
}

export const SIGNER_KEY = 'document.signer';

export function documentRoutes({ prisma, storageDir, pdfConverter, editor }: AppContext): Router {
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
    // Nhãn của trường đã biết lấy theo từ điển hiện tại, không theo lúc tải mẫu lên.
    const fields = fieldsOf(version.placeholders).map((f) =>
      f.known && isKnownField(f.name) ? { ...f, label: FIELD_DICTIONARY[f.name].label } : f,
    );
    // Ô ký hiệu luôn có trên form, kể cả khi mẫu không dùng {ky_hieu_van_ban}.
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

  const qualificationCatalog = () =>
    prisma.qualification.findMany({
      where: { deletedAt: null },
      select: { name: true, fullName: true },
    });

  /** Tạo từ quy trình: đúng lần bổ nhiệm, bước còn thao tác được, mẫu thuộc bước đó. */
  async function caseContext(
    db: Prisma.TransactionClient,
    actor: Actor,
    target: {
      caseId: number;
      stepNo: number;
      appointmentId: number;
      templateStep: number | null;
      caseType?: 'REAPPOINT' | 'NEW';
    },
  ) {
    const { row, states, stepId } = await loadCase(db, actor, target.caseId);
    if (row.appointmentId !== target.appointmentId) {
      throw new AppError(400, 'CASE_MISMATCH', 'Quy trình không thuộc lần bổ nhiệm này.');
    }
    if (target.caseType && target.caseType !== row.type) {
      throw new AppError(400, 'TEMPLATE_TYPE', 'Mẫu không dùng cho loại quy trình này.');
    }
    if (target.templateStep !== null && target.templateStep !== target.stepNo) {
      throw new AppError(400, 'TEMPLATE_STEP', 'Mẫu không dùng cho bước này.');
    }
    return {
      state: assertEditable(row.status, states, target.stepNo),
      stepId: stepId(target.stepNo),
    };
  }

  /** Hội nghị được chọn phải thuộc đúng quy trình. */
  async function pickMeeting(caseId: number | undefined, meetingId: number | undefined) {
    if (!meetingId) return null;
    const found = caseId
      ? (await loadMeetings(prisma, caseId)).find((m) => m.id === meetingId)
      : undefined;
    if (!found) throw new AppError(400, 'UNKNOWN_MEETING', 'Hội nghị không thuộc quy trình này.');
    return found;
  }

  /** Bảng lặp do hệ thống điền từ dữ liệu hội nghị, không lấy từ form. */
  async function addLists(
    data: RenderData,
    fields: TemplateField[],
    caseId: number | undefined,
    meetingId: number | undefined,
  ) {
    const lists = new Set(fields.filter((f) => f.list !== null).map((f) => f.list!));
    if (lists.size === 0 && !templateNeedsMeeting(fields)) return;
    if (!caseId) {
      throw new AppError(400, 'NEED_CASE', 'Mẫu này chỉ tạo được từ bước của quy trình.');
    }
    const meeting = await pickMeeting(caseId, meetingId);
    if (templateNeedsMeeting(fields) && !meeting) {
      throw new AppError(400, 'MEETING_REQUIRED', 'Chọn hội nghị mà văn bản nói tới.');
    }
    if (lists.has('thanh_phan')) data.thanh_phan = memberRows(meeting!.participants);
    if (lists.has('ban_kiem_phieu')) data.ban_kiem_phieu = memberRows(meeting!.board);
    if (lists.has('hoi_nghi')) data.hoi_nghi = meetingRows(await loadMeetings(prisma, caseId));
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
          caseType: template.caseType,
        }),
      );
      fromCase = {
        so_van_ban_den: state.input.number ?? '',
        ky_hieu_van_ban_den: state.input.symbol ?? '',
        ngay_van_ban_den: state.input.date ?? '',
        so_van_ban: state.output.number ?? '',
        // Chưa ghi ký hiệu ở mục phát hành thì điền sẵn ký hiệu mặc định của bước.
        ky_hieu_van_ban:
          state.output.symbol ||
          REAPPOINT_STEPS.find((s) => s.no === Number(req.query.stepNo))?.defaultFormSymbol ||
          '',
        ngay_ky: state.output.date ?? '',
        ngay_thang_ky: state.output.date ?? '',
      };
    }
    const meeting = await pickMeeting(
      req.query.caseId ? idParam(req.query.caseId) : undefined,
      req.query.meetingId ? idParam(req.query.meetingId) : undefined,
    );
    const meetingCount = req.query.caseId
      ? (await loadMeetings(prisma, idParam(req.query.caseId))).length
      : 0;
    // Văn bản đến và văn bản đi đã ghi ở các bước của quy trình dùng được ở mọi bước sau.
    const fromSteps: Record<string, string> = {};
    let newTerm: { termYears: number | null; endDate: string | null; termLabel: string | null } = {
      termYears: null,
      endDate: null,
      termLabel: null,
    };
    if (req.query.caseId) {
      const caseRow = await prisma.case.findFirst({
        where: { id: idParam(req.query.caseId), deletedAt: null },
        include: {
          steps: { include: { externalDocs: { where: { deletedAt: null, kind: 'INPUT' } } } },
        },
      });
      for (const step of caseRow?.steps ?? []) {
        const key = INPUT_DOC_KEYS[step.stepNo];
        const doc = step.externalDocs[0];
        if (key && doc) {
          fromSteps[`so_${key}`] = doc.number ?? '';
          fromSteps[`ky_hieu_${key}`] = doc.symbol ?? '';
          fromSteps[`ngay_${key}`] = toIsoOrNull(doc.date) ?? '';
        }
        if (step.stepNo < 8 && step.outputNumber) {
          fromSteps[`so_vb_b${step.stepNo}`] = step.outputNumber;
          fromSteps[`ky_hieu_vb_b${step.stepNo}`] = step.outputSymbol ?? '';
          fromSteps[`ngay_vb_b${step.stepNo}`] = toIsoOrNull(step.outputDate) ?? '';
        }
      }
      newTerm = {
        termYears: caseRow?.newTermYears ?? null,
        endDate: toIsoOrNull(caseRow?.newEndDate ?? null),
        termLabel: caseRow?.newTermLabel ?? null,
      };
    }
    const ratingText = (ratings: { year: number; rating: RatingCode }[], y: number) => {
      const found = ratings.find((x) => x.year === y);
      return found ? RATING_LABELS[found.rating] : '';
    };
    const documentYear = Number((fromCase.ngay_ky || todayIso()).slice(0, 4));
    const { name: signerName, title: signerTitle } = await signer();
    const known: Record<string, string> = {
      ho_ten: person.fullName,
      // Nam là Ông, Nữ là Bà; giới tính khác hoặc chưa ghi thì để trống cho người tạo chọn.
      ma_so_chuc_danh: person.jobCode ?? '',
      chuc_danh_nghe_nghiep: person.jobTitle ?? '',
      ...Object.fromEntries(
        RATING_SLOTS.map((s) => [s.rating, ratingText(person.ratings, documentYear - s.offset)]),
      ),
      ong_ba: person.gender === 'MALE' ? 'Ông' : person.gender === 'FEMALE' ? 'Bà' : '',
      ngay_sinh: toIsoOrNull(person.dob) ?? '',
      trinh_do: expandQualification(person.qualifications ?? '', await qualificationCatalog()),
      chuc_vu: appointment.position.name,
      don_vi: appointment.unit.name,
      so_qd_cu: appointment.decisionNo,
      ky_hieu_qd_cu: appointment.decisionSymbol ?? '',
      ngay_qd_cu: toIso(appointment.decisionDate),
      nhiem_ky:
        appointment.termLabel ||
        `${toIso(appointment.startDate).slice(0, 4)}-${toIso(appointment.endDate).slice(0, 4)}`,
      tu_ngay: toIso(appointment.startDate),
      den_ngay: toIso(appointment.endDate),
      thoi_han: String(appointment.termYears).padStart(2, '0'),
      // Năm ký; chưa có ngày ký thì năm hiện tại.
      nam: String(documentYear),
      nam_1: String(documentYear - 1),
      nam_2: String(documentYear - 2),
      nam_3: String(documentYear - 3),
      nguoi_ky: signerName,
      chuc_vu_nguoi_ky: signerTitle,
      ...fromSteps,
      so_hoi_nghi: String(meetingCount),
      ...newTermValues(
        appointment,
        fromCase.ngay_ky || '',
        newTerm,
        toIsoOrNull(person.retirementDate),
      ),
      // Bổ nhiệm mới chưa có quyết định, nhiệm kỳ cũ.
      ...(appointment.status === 'PROPOSED' && {
        so_qd_cu: '',
        ky_hieu_qd_cu: '',
        ngay_qd_cu: '',
        nhiem_ky: '',
        tu_ngay: '',
        den_ngay: '',
      }),
      ...(meeting ? meetingValues(meeting) : {}),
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
      needsMeeting: templateNeedsMeeting(fields),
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
    const data: RenderData = formatValues(fields, input.values);
    const target = input.caseId
      ? {
          caseId: input.caseId,
          stepNo: input.stepNo ?? 0,
          appointmentId: appointment.id,
          templateStep: template.stepNo,
          caseType: template.caseType,
        }
      : null;
    if (target) await prisma.$transaction((tx) => caseContext(tx, actor, target));
    await addLists(data, fields, input.caseId, input.meetingId);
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
            stepNo: target?.stepNo,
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
    const actor = actorOf(req);
    let where: Prisma.DocumentWhereInput;
    if (req.query.caseId) {
      // Văn bản của một bước (hoặc cả quy trình).
      const row = await prisma.case.findFirst({
        where: { id: idParam(req.query.caseId), deletedAt: null },
        include: { appointment: true },
      });
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy hồ sơ.');
      await findViewable(prisma, actor, row.appointment.personId);
      where = {
        deletedAt: null,
        caseId: row.id,
        ...(req.query.stepNo ? { stepNo: idParam(req.query.stepNo) } : {}),
      };
    } else {
      const personId = idParam(req.query.personId);
      await findViewable(prisma, actor, personId);
      where = { deletedAt: null, appointment: { personId } };
    }
    const documents = await prisma.document.findMany({
      where,
      include: { templateVersion: { include: { template: true } }, file: true, createdBy: true },
      orderBy: { id: 'desc' },
    });
    res.json(
      documents.map((d): DocumentDto => ({
        id: d.id,
        templateCode: d.templateVersion.template.code,
        templateName: d.templateVersion.template.name,
        version: d.templateVersion.version,
        stepNo: d.stepNo,
        number: d.number,
        symbol: d.symbol,
        hasPdf: d.pdfFileId !== null,
        date: toIsoOrNull(d.date),
        fileName: d.file.originalName,
        createdBy: d.createdBy.fullName,
        createdAt: d.createdAt.toISOString(),
      })),
    );
  });

  const pdfName = (name: string) => `${name.replace(/\.[^.]+$/, '')}.pdf`;

  /** Chuyển một lần, các lần sau dùng lại bản đã chuyển. */
  router.post('/:id/pdf', create, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const convert = pdfConverter ?? createLibreOfficeConverter();
    const document = await prisma.document.findFirst({
      where: { id, deletedAt: null },
      include: { file: true, appointment: true },
    });
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    await findEditable(prisma, actor, document.appointment.personId);
    if (!document.pdfFileId) {
      const format = document.file.path.endsWith('.xlsx') ? 'xlsx' : 'docx';
      const pdf = await convert(await loadFile(storageDir, document.file.path), format);
      const path = await saveFile(storageDir, 'generated', 'pdf', pdf);
      let kept = false;
      try {
        await prisma.$transaction(async (tx) => {
          // Hai người bấm cùng lúc: người đến sau dùng bản của người trước.
          await tx.$queryRaw`SELECT id FROM documents WHERE id = ${id} FOR UPDATE`;
          const fresh = await tx.document.findUniqueOrThrow({ where: { id } });
          if (fresh.pdfFileId) return;
          const file = await tx.storedFile.create({
            data: {
              ownerType: 'DOCUMENT',
              ownerId: id,
              originalName: pdfName(document.file.originalName),
              path,
              mime: 'application/pdf',
              size: pdf.length,
              uploadedById: actor.userId,
            },
          });
          await tx.document.update({ where: { id }, data: { pdfFileId: file.id } });
          await audit(tx, {
            userId: actor.userId,
            action: 'convert_pdf',
            resource: 'document',
            resourceId: id,
            ip: actor.ip,
          });
          kept = true;
        });
      } finally {
        if (!kept) await rm(join(storageDir, path), { force: true });
      }
    }
    res.status(204).end();
  });

  /** Văn bản mà người dùng được sửa nội dung: đúng quyền hồ sơ và bước chưa khóa. */
  async function editableDocument(actor: Actor, id: number) {
    const document = await prisma.document.findFirst({
      where: { id, deletedAt: null },
      include: { appointment: true, file: true },
    });
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    await prisma.$transaction((tx) => assertDocumentEditable(tx, actor, document));
    return document;
  }

  const needEditor = () => {
    if (!editor) {
      throw new AppError(503, 'EDITOR_DISABLED', 'Máy chủ chưa bật trình soạn thảo Word.');
    }
    return editor;
  };

  /** Mở file Word trong trình soạn thảo nhúng: trả cấu hình đã ký cho ONLYOFFICE. */
  router.post('/:id/edit-session', create, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const settings = needEditor();
    const document = await editableDocument(actor, id);
    await audit(prisma, {
      userId: actor.userId,
      action: 'open_editor',
      resource: 'document',
      resourceId: id,
      ip: actor.ip,
    });
    const access = issueAccessToken({ documentId: id, userId: actor.userId }, settings.jwtSecret);
    const fileType = document.file.path.endsWith('.xlsx') ? 'xlsx' : 'docx';
    const config = {
      document: {
        fileType,
        key: await sessionKey(prisma, id),
        title: document.file.originalName,
        url: `${settings.baseUrl}/editor/files/${id}/contents?token=${access}`,
        permissions: { edit: true, download: false, print: true },
      },
      documentType: fileType === 'xlsx' ? 'cell' : 'word',
      editorConfig: {
        mode: 'edit',
        lang: 'vi',
        callbackUrl: `${settings.baseUrl}/editor/files/${id}/callback?token=${access}`,
        user: { id: String(actor.userId), name: actor.fullName },
        customization: {
          forcesave: true,
          autosave: true,
          compactHeader: true,
          // Không có từ điển tiếng Việt: để bật thì cả trang bị gạch đỏ.
          features: { spellcheck: { mode: false } },
        },
      },
    };
    res.json({
      scriptUrl: '/onlyoffice/web-apps/apps/api/documents/api.js',
      config: { ...config, token: signJwt(config, settings.jwtSecret) },
    });
  });

  /** Lưu ngay bản đang sửa trong trình soạn thảo (phiên vẫn mở). */
  router.post('/:id/force-save', create, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const settings = needEditor();
    await editableDocument(actor, id);
    await forceSave(prisma, settings, id);
    res.status(204).end();
  });

  router.get('/:id/pdf', view, requirePermission('file:export'), async (req, res) => {
    const actor = actorOf(req);
    const document = await prisma.document.findFirst({
      where: { id: idParam(req.params.id), deletedAt: null },
      include: { pdfFile: true, appointment: true },
    });
    if (!document) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy văn bản.');
    await findViewable(prisma, actor, document.appointment.personId);
    if (!document.pdfFile) {
      throw new AppError(404, 'NO_PDF', 'Văn bản chưa được chuyển sang PDF/A.');
    }
    const inline = req.query.inline === '1';
    await audit(prisma, {
      userId: actor.userId,
      action: inline ? 'preview_pdf' : 'download_pdf',
      resource: 'document',
      resourceId: document.id,
      ip: actor.ip,
    });
    const name = encodeURIComponent(document.pdfFile.originalName);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${name}`,
    );
    res.send(await loadFile(storageDir, document.pdfFile.path));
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
