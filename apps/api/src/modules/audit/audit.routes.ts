import ExcelJS from 'exceljs';
import { Router } from 'express';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { audit } from '../../lib/audit.js';
import { actorOf, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';

const querySchema = z.object({
  userId: z.coerce.number().int().positive().optional(),
  action: z.string().trim().max(64).optional(),
  resource: z.string().trim().max(64).optional(),
  /** Mã đối tượng (ví dụ id hồ sơ). */
  resourceId: z.string().trim().max(64).optional(),
  /** YYYY-MM-DD, tính theo ngày (giờ Việt Nam). */
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

const EXPORT_LIMIT = 20_000;

/** Nhật ký hệ thống: chỉ người có quyền xem nhật ký (mặc định ADMIN); chỉ đọc, không sửa, xoá. */
export function auditRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const view = requirePermission('audit:view');

  const whereOf = (q: z.infer<typeof querySchema>): Prisma.AuditLogWhereInput => ({
    ...(q.userId && { userId: q.userId }),
    ...(q.action && { action: q.action }),
    ...(q.resource && { resource: q.resource }),
    ...(q.resourceId && { resourceId: q.resourceId }),
    ...((q.from || q.to) && {
      createdAt: {
        // Ngày theo giờ Việt Nam (UTC+7).
        ...(q.from && { gte: new Date(`${q.from}T00:00:00+07:00`) }),
        ...(q.to && { lt: new Date(new Date(`${q.to}T00:00:00+07:00`).getTime() + 86_400_000) }),
      },
    }),
  });

  router.get('/', view, async (req, res) => {
    const q = querySchema.parse(req.query);
    const where = whereOf(q);
    const [total, rows] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        include: { user: { select: { fullName: true, username: true } } },
        orderBy: { id: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    res.json({
      total,
      items: rows.map((r) => ({
        id: Number(r.id),
        createdAt: r.createdAt.toISOString(),
        userId: r.userId,
        userName: r.user ? `${r.user.fullName} (${r.user.username})` : null,
        action: r.action,
        resource: r.resource,
        resourceId: r.resourceId,
        detail: r.detail,
        ip: r.ip,
      })),
    });
  });

  // Giá trị để lọc: hành động và đối tượng đã xuất hiện trong nhật ký.
  router.get('/facets', view, async (_req, res) => {
    const [actions, resources] = await Promise.all([
      prisma.auditLog.groupBy({ by: ['action'], orderBy: { action: 'asc' } }),
      prisma.auditLog.groupBy({ by: ['resource'], orderBy: { resource: 'asc' } }),
    ]);
    res.json({
      actions: actions.map((a) => a.action),
      resources: resources.map((r) => r.resource),
    });
  });

  router.get('/export', view, requirePermission('file:export'), async (req, res) => {
    const actor = actorOf(req);
    const q = querySchema.parse(req.query);
    const rows = await prisma.auditLog.findMany({
      where: whereOf(q),
      include: { user: { select: { fullName: true, username: true } } },
      orderBy: { id: 'desc' },
      take: EXPORT_LIMIT,
    });
    // Ghi việc xuất nhật ký (cả điều kiện lọc) trước khi trả file.
    await audit(prisma, {
      userId: actor.userId,
      action: 'export',
      resource: 'audit',
      detail: { rows: rows.length, filters: q },
      ip: actor.ip,
    });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Nhật ký');
    sheet.addRow([
      'STT',
      'Thời điểm',
      'Người dùng',
      'Hành động',
      'Đối tượng',
      'Mã đối tượng',
      'Chi tiết',
      'IP',
    ]).font = {
      bold: true,
    };
    for (const [i, r] of rows.entries()) {
      sheet.addRow([
        i + 1,
        r.createdAt.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
        r.user ? `${r.user.fullName} (${r.user.username})` : '',
        r.action,
        r.resource,
        r.resourceId ?? '',
        r.detail ? JSON.stringify(r.detail) : '',
        r.ip ?? '',
      ]);
    }
    [6, 22, 28, 18, 16, 14, 60, 16].forEach((width, i) => (sheet.getColumn(i + 1).width = width));
    res.attachment('nhat-ky-he-thong.xlsx');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(Buffer.from(await workbook.xlsx.writeBuffer()));
  });

  return router;
}
