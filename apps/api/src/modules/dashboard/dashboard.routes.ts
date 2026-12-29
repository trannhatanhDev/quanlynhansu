import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  alertSettingsSchema,
  type AlertSettings,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import { Router, type Request, type Response } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { defaultTermYears } from '../../lib/settings.js';
import { runAlertJob } from '../notifications/notifications.service.js';
import { retirementRoadmap } from '../persons/persons.service.js';
import {
  dashboardList,
  dashboardListSchema,
  listWorkbook,
  overviewWorkbook,
  timelineWorkbook,
} from './dashboard.list.js';
import {
  alertRows,
  loadDeadlineSettings,
  overview,
  parseFilters,
  personTimeline,
} from './dashboard.service.js';

/** Cấu hình mức cảnh báo, hạn bước 1, hạn quyết định, ngày nghỉ lễ. */
export function alertSettingsRoutes({ prisma }: AppContext): Router {
  const router = Router();
  router.use(requirePermission('setting:manage'));

  router.get('/', async (_req, res) => {
    const s = await loadDeadlineSettings(prisma);
    const body: AlertSettings = {
      levels: s.levels,
      notifyDueDays: s.notifyDueDays,
      decisionWorkingDays: s.decisionWorkingDays,
      holidays: s.holidays,
      minSuccessors:
        ((await prisma.setting.findUnique({ where: { key: 'planning.min_successors' } }))?.value as
          number | undefined) ?? 1,
      newMinMonths:
        ((await prisma.setting.findUnique({ where: { key: 'appointment.new_min_months' } }))
          ?.value as number | undefined) ?? 60,
      minMonthsByTerm: s.minMonthsByTerm,
      defaultTermYears: await defaultTermYears(prisma),
      retirementRoadmap: await retirementRoadmap(prisma),
    };
    res.json(body);
  });

  router.put('/', async (req, res) => {
    const actor = actorOf(req);
    const v = alertSettingsSchema.parse(req.body);
    const entries: [string, unknown][] = [
      ['alert.levels_days', v.levels],
      ['reappointment.notify_due_days', v.notifyDueDays],
      ['reappointment.decision_due_working_days', v.decisionWorkingDays],
      ['alert.holidays', v.holidays],
      ['planning.min_successors', v.minSuccessors],
      ['appointment.new_min_months', v.newMinMonths],
      ['retirement.min_months_by_term', v.minMonthsByTerm],
      ['appointment.default_term_years', v.defaultTermYears],
      ['retirement.age_roadmap', v.retirementRoadmap],
    ];
    for (const [key, value] of entries) {
      // Mục không gửi lên thì giữ nguyên giá trị đang dùng.
      if (value === undefined) continue;
      await prisma.setting.upsert({
        where: { key },
        update: { value: value as never },
        create: { key, value: value as never, description: key },
      });
    }
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'setting',
      resourceId: 'alerts',
      detail: v as never,
      ip: actor.ip,
    });
    res.json(v);
  });

  return router;
}

/** Dùng chung cho danh sách và file Excel để hai nơi luôn khớp nhau. */
const alertsFor = (prisma: PrismaClient, req: Request) =>
  alertRows(prisma, actorOf(req), parseFilters(req.query), undefined, req.query.inProgress === '1');

export function dashboardRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const view = requirePermission('dashboard:view');

  router.get('/overview', view, async (req, res) => {
    res.json(await overview(prisma, actorOf(req), parseFilters(req.query)));
  });

  router.get('/alerts', view, async (req, res) => {
    res.json(await alertsFor(prisma, req));
  });

  router.get('/alerts/export', view, requirePermission('file:export'), async (req, res) => {
    const actor = actorOf(req);
    const rows = await alertsFor(prisma, req);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Cảnh báo hết nhiệm kỳ');
    sheet.addRow([
      'STT',
      'Họ và tên',
      'Chức vụ',
      'Đơn vị',
      'Hết nhiệm kỳ',
      'Số ngày còn lại',
      'Mức cảnh báo',
      'Cờ',
      'Bước hiện tại',
      'Trạng thái',
    ]).font = { bold: true };
    for (const [i, r] of rows.entries()) {
      sheet.addRow([
        i + 1,
        r.fullName,
        r.positionName,
        r.unitName,
        r.endDate.split('-').reverse().join('/'),
        r.daysLeft,
        r.level ? ALERT_LEVEL_LABELS[r.level] : '',
        r.flags.map((f) => ALERT_FLAG_LABELS[f]).join('; '),
        r.currentStep ? `Bước ${r.currentStep}` : 'Chưa mở quy trình',
        r.statusLabel,
      ]);
    }
    sheet.columns.forEach((c, i) => (c.width = i === 0 ? 6 : 22));
    await audit(prisma, {
      userId: actor.userId,
      action: 'export_alerts',
      resource: 'dashboard',
      detail: { rows: rows.length },
      ip: actor.ip,
    });
    res.attachment('canh-bao-het-nhiem-ky.xlsx');
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(Buffer.from(await workbook.xlsx.writeBuffer()));
  });

  const exportExcel = requirePermission('file:export');
  const sendExcel = async (
    req: Request,
    res: Response,
    file: { name: string; body: Buffer },
    action: string,
    detail: object,
  ) => {
    const actor = actorOf(req);
    await audit(prisma, {
      userId: actor.userId,
      action,
      resource: 'dashboard',
      detail: detail as never,
      ip: actor.ip,
    });
    res.attachment(file.name);
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(file.body);
  };

  // Danh sách đứng sau một số liệu, một phần của biểu đồ.
  const listFor = async (req: Request) => {
    const query = dashboardListSchema.parse(req.query);
    const rows = await dashboardList(prisma, actorOf(req), parseFilters(req.query), query);
    return { query, rows };
  };
  router.get('/list', view, async (req, res) => {
    res.json((await listFor(req)).rows);
  });
  router.get('/list/export', view, exportExcel, async (req, res) => {
    const { query, rows } = await listFor(req);
    const file = { name: 'danh-sach-dashboard.xlsx', body: await listWorkbook(rows) };
    await sendExcel(req, res, file, 'export_list', { ...query, rows: rows.length });
  });

  router.get('/overview/export', view, exportExcel, async (req, res) => {
    const actor = actorOf(req);
    const filters = parseFilters(req.query);
    const [data, rows, unit, position] = await Promise.all([
      overview(prisma, actor, filters),
      // Mỗi lượt bổ nhiệm một dòng.
      dashboardList(prisma, actor, filters, { kind: 'unit', value: [] }),
      filters.unitId ? prisma.unit.findUnique({ where: { id: filters.unitId } }) : null,
      filters.positionId ? prisma.position.findUnique({ where: { id: filters.positionId } }) : null,
    ]);
    const filterText =
      [
        unit && `Đơn vị: ${unit.name}`,
        position && `Chức vụ: ${position.name}`,
        filters.year && `Hết nhiệm kỳ năm ${filters.year}`,
      ]
        .filter(Boolean)
        .join('; ') || 'Tất cả đơn vị được xem';
    const file = {
      name: 'thong-ke-nhan-su.xlsx',
      body: await overviewWorkbook(data, rows, filterText),
    };
    await sendExcel(req, res, file, 'export_overview', { ...filters, rows: rows.length });
  });

  router.get('/timeline/:personId/export', view, exportExcel, async (req, res) => {
    const personId = idParam(req.params.personId);
    const { personName, items } = await personTimeline(prisma, actorOf(req), personId);
    const file = {
      name: 'qua-trinh-giu-chuc-vu.xlsx',
      body: await timelineWorkbook(personName, items),
    };
    await sendExcel(req, res, file, 'export_timeline', { personId, rows: items.length });
  });

  router.get('/timeline/:personId', view, async (req, res) => {
    res.json(await personTimeline(prisma, actorOf(req), idParam(req.params.personId)));
  });

  // Chạy tay job cảnh báo (mặc định chỉ quản trị cấu hình).
  router.post('/run-alert-job', requirePermission('setting:manage'), async (_req, res) => {
    res.json(await runAlertJob(prisma));
  });

  return router;
}
