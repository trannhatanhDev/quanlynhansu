import {
  newTemplateSchema,
  templateFieldsSchema,
  templateInfoSchema,
  type TemplateDto,
  type TemplateField,
  type TemplateVersionDto,
} from '@qlns/shared';
import { join } from 'node:path';
import { Router, type Request } from 'express';
import { scanDocx } from '../../documents/docx.js';
import { assertListsSupported, describeFields } from '../../documents/placeholders.js';
import { scanXlsx } from '../../documents/xlsx.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type Actor, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { saveFile } from '../../storage/files.js';
import { receiveFiles } from '../files/upload.js';

export const OFFICE_MIME = {
  DOCX: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

const latest = {
  versions: { where: { deletedAt: null }, orderBy: { version: 'desc' }, take: 1 },
} satisfies Prisma.TemplateInclude;
type TemplateRow = Prisma.TemplateGetPayload<{ include: typeof latest }>;

export const fieldsOf = (json: Prisma.JsonValue) => json as unknown as TemplateField[];

const toDto = (t: TemplateRow): TemplateDto => {
  const current = t.versions[0];
  return {
    id: t.id,
    code: t.code,
    name: t.name,
    docType: t.docType,
    stepNo: t.stepNo,
    caseType: t.caseType,
    active: t.active,
    current: current
      ? {
          version: current.version,
          format: current.format,
          fields: fieldsOf(current.placeholders),
        }
      : null,
  };
};

const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy mẫu.');

async function inspectUpload(req: Request) {
  const file = (req.files as Express.Multer.File[] | undefined)?.[0];
  if (!file) throw new AppError(400, 'NO_FILE', 'Chưa chọn file mẫu.');
  const extension = file.originalname.split('.').pop()?.toLowerCase();
  if (extension !== 'docx' && extension !== 'xlsx') {
    throw new AppError(400, 'INVALID_TEMPLATE', 'Chỉ nhận file .docx hoặc .xlsx (không macro).');
  }
  const scan = extension === 'docx' ? scanDocx(file.buffer) : await scanXlsx(file.buffer);
  assertListsSupported(scan);
  return {
    file,
    extension,
    format: extension === 'docx' ? ('DOCX' as const) : ('XLSX' as const),
    scan,
  };
}

export function templateRoutes({ prisma, storageDir }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('template:manage');

  const find = async (id: number) => {
    const template = await prisma.template.findFirst({
      where: { id, deletedAt: null },
      include: latest,
    });
    if (!template) throw notFound();
    return template;
  };
  const log = (actor: Actor, action: string, id: number, detail?: Prisma.InputJsonValue) =>
    audit(prisma, {
      userId: actor.userId,
      action,
      resource: 'template',
      resourceId: id,
      detail,
      ip: actor.ip,
    });

  async function addVersion(
    actor: Actor,
    template: TemplateRow,
    upload: Awaited<ReturnType<typeof inspectUpload>>,
  ) {
    const { file, extension, format, scan } = upload;
    const previous = template.versions[0];
    const fields = describeFields(scan, previous ? fieldsOf(previous.placeholders) : []);
    const path = await saveFile(storageDir, 'templates', extension, file.buffer);
    await prisma.$transaction(async (tx) => {
      const stored = await tx.storedFile.create({
        data: {
          ownerType: 'TEMPLATE_VERSION',
          ownerId: template.id,
          originalName: file.originalname.slice(-255),
          path,
          mime: OFFICE_MIME[format],
          size: file.size,
          uploadedById: actor.userId,
        },
      });
      const version = await tx.templateVersion.create({
        data: {
          templateId: template.id,
          version: (previous?.version ?? 0) + 1,
          format,
          fileId: stored.id,
          placeholders: fields as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.storedFile.update({ where: { id: stored.id }, data: { ownerId: version.id } });
    });
    await log(actor, 'import', template.id, { fields: fields.map((f) => f.name) });
  }

  // Người tạo văn bản chỉ cần danh sách mẫu đang dùng.
  router.get('/', async (req, res) => {
    const { permissions } = actorOf(req);
    const manager = permissions.has('template:manage');
    if (!manager && !permissions.has('reappointment:process')) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');
    }
    const templates = await prisma.template.findMany({
      where: { deletedAt: null, ...(!manager && { active: true }) },
      include: latest,
      orderBy: [{ stepNo: 'asc' }, { code: 'asc' }],
    });
    res.json(templates.map(toDto));
  });

  // multipart: file + trường "info" (JSON).
  router.post('/', manage, receiveFiles, async (req, res) => {
    const actor = actorOf(req);
    let raw: unknown;
    try {
      raw = JSON.parse(String(req.body?.info ?? ''));
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Thiếu thông tin mẫu.');
    }
    const data = newTemplateSchema.parse(raw);
    if (await prisma.template.findUnique({ where: { code: data.code } })) {
      throw new AppError(409, 'DUPLICATE', 'Mã mẫu đã tồn tại.');
    }
    // Quét file trước khi ghi gì để không tạo mẫu hỏng.
    const upload = await inspectUpload(req);
    const created = await prisma.template.create({ data, include: latest });
    await addVersion(actor, created, upload);
    res.status(201).json(toDto(await find(created.id)));
  });

  router.put('/:id', manage, async (req, res) => {
    const id = idParam(req.params.id);
    const data = templateInfoSchema.parse(req.body);
    await find(id);
    await prisma.template.update({ where: { id }, data });
    await log(actorOf(req), 'update', id, data);
    res.json(toDto(await find(id)));
  });

  router.post('/:id/versions', manage, receiveFiles, async (req, res) => {
    const id = idParam(req.params.id);
    const template = await find(id);
    await addVersion(actorOf(req), template, await inspectUpload(req));
    res.status(201).json(toDto(await find(id)));
  });

  // Khai báo nhãn, kiểu, bắt buộc cho trường ngoài từ điển.
  router.put('/:id/fields', manage, async (req, res) => {
    const id = idParam(req.params.id);
    const { fields } = templateFieldsSchema.parse(req.body);
    const current = (await find(id)).versions[0];
    if (!current) throw new AppError(409, 'NO_VERSION', 'Mẫu chưa có file.');
    const updated = fieldsOf(current.placeholders).map((field) => {
      const change = field.known ? undefined : fields.find((f) => f.name === field.name);
      return change ? { ...field, ...change } : field;
    });
    await prisma.templateVersion.update({
      where: { id: current.id },
      data: { placeholders: updated as unknown as Prisma.InputJsonValue },
    });
    await log(actorOf(req), 'update_fields', id);
    res.json(toDto(await find(id)));
  });

  router.get('/:id/versions', manage, async (req, res) => {
    const id = idParam(req.params.id);
    await find(id);
    const versions = await prisma.templateVersion.findMany({
      where: { templateId: id, deletedAt: null },
      include: { file: true },
      orderBy: { version: 'desc' },
    });
    res.json(
      versions.map((v): TemplateVersionDto => ({
        id: v.id,
        version: v.version,
        format: v.format,
        fileName: v.file.originalName,
        createdAt: v.createdAt.toISOString(),
        fields: fieldsOf(v.placeholders),
      })),
    );
  });

  router.get('/:id/versions/:versionId/file', manage, async (req, res, next) => {
    const version = await prisma.templateVersion.findFirst({
      where: {
        id: idParam(req.params.versionId),
        templateId: idParam(req.params.id),
        deletedAt: null,
      },
      include: { file: true },
    });
    if (!version) throw notFound();
    res.download(join(storageDir, version.file.path), version.file.originalName, (error) => {
      if (error && !res.headersSent) next(error);
    });
  });

  return router;
}
