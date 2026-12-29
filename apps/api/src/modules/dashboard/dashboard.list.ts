/** Danh sách đứng sau từng số liệu của dashboard và các file Excel tương ứng. */
import {
  DASHBOARD_LISTS,
  DOSSIER_STATE_LABELS,
  REAPPOINT_STEPS,
  appointmentStatusLabel,
  formatVietnameseDate,
  type DashboardListKind,
  type DashboardListRow,
  type DashboardOverview,
  type DossierItemDto,
  type TimelineItem,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import type { Actor } from '../../lib/context.js';
import { todayIso, toIso, toIsoOrNull } from '../../lib/date.js';
import { addMonths } from '../../rules/eligibility.js';
import {
  DOSSIER_LIST_STATES,
  activeAppointments,
  ageLabel,
  completedWhere,
  dossierCases,
  genderLabel,
  hasState,
  newInProgressWhere,
  newStepLabel,
  qualificationLabel,
  trendRows,
  type DashboardFilters,
  type Row,
} from './dashboard.service.js';

export const dashboardListSchema = z.object({
  kind: z.enum(Object.keys(DASHBOARD_LISTS) as [DashboardListKind, ...DashboardListKind[]], {
    error: 'Danh sách không hợp lệ.',
  }),
  /** Nhãn của phần biểu đồ được bấm; bỏ trống thì lấy tất cả. */
  value: z
    .union([z.string().max(255), z.array(z.string().max(255)).max(20)])
    .optional()
    .transform((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v])),
  /** '1': lấy phần còn lại ngoài các nhãn đã nêu (nhóm "Khác" của biểu đồ). */
  other: z.literal('1').optional(),
});
export type DashboardListQuery = z.infer<typeof dashboardListSchema>;

type CaseLink = DashboardListRow['process'];
type Held = Pick<Row, 'id' | 'personId' | 'person' | 'position' | 'unit' | 'endDate'>;

const toRow = (a: Held, detail: string, process: CaseLink = null): DashboardListRow => ({
  key: String(a.id),
  personId: a.personId,
  fullName: a.person.fullName,
  positionName: a.position.name,
  unitName: a.unit.name,
  endDate: toIso(a.endDate),
  detail,
  process,
});

const statusOf = (a: Row) =>
  appointmentStatusLabel({
    ...a,
    status: 'ACTIVE',
    processing: a.cases[0]?.status === 'IN_PROGRESS',
  });
const processOf = (a: Row): CaseLink =>
  a.cases[0] ? { type: 'REAPPOINT', appointmentId: a.id } : null;

/** Mỗi người một dòng; người giữ nhiều chức vụ thì gộp chức vụ, đơn vị. */
function byPerson(rows: Row[], detail: (a: Row) => string): DashboardListRow[] {
  const people = new Map<number, Row[]>();
  for (const a of rows) people.set(a.personId, [...(people.get(a.personId) ?? []), a]);
  const joined = (values: string[]) => [...new Set(values)].join('; ');
  return [...people.values()].map((held) => ({
    ...toRow(held[0]!, detail(held[0]!)),
    key: `p${held[0]!.personId}`,
    positionName: joined(held.map((a) => a.position.name)),
    unitName: joined(held.map((a) => a.unit.name)),
  }));
}

const stepText = (label: string, stepNo: number) =>
  `${label}: ${REAPPOINT_STEPS[stepNo - 1]?.name ?? ''}`;

const dossierText = (items: DossierItemDto[], states: readonly string[]) =>
  states
    .map((state) => ({ state, found: items.filter((i) => i.state === state) }))
    .filter((g) => g.found.length > 0)
    .map(
      (g) =>
        `${DOSSIER_STATE_LABELS[g.state as DossierItemDto['state']]} (${g.found.length}): ` +
        g.found
          .map((i) =>
            i.validUntil ? `${i.name} – đến ${formatVietnameseDate(i.validUntil)}` : i.name,
          )
          .join('; '),
    )
    .join('. ');

const caseInclude = {
  steps: true,
  appointment: { include: { person: true, position: true, unit: true } },
} satisfies Prisma.CaseInclude;

export async function dashboardList(
  prisma: PrismaClient,
  actor: Actor,
  filters: DashboardFilters,
  query: DashboardListQuery,
  today = todayIso(),
): Promise<DashboardListRow[]> {
  const { kind } = query;
  const matches = (label: string) =>
    query.value.length === 0 || query.value.includes(label) !== (query.other === '1');
  const year = Number(today.slice(0, 4));

  switch (kind) {
    case 'holding':
      return byPerson(await activeAppointments(prisma, actor, filters), statusOf);
    case 'gender':
    case 'age':
    case 'qualification': {
      const label = (a: Row) =>
        kind === 'gender'
          ? genderLabel(a.person)
          : kind === 'age'
            ? ageLabel(a.person, today)
            : qualificationLabel(a.person);
      const rows = await activeAppointments(prisma, actor, filters);
      return byPerson(
        rows.filter((a) => matches(label(a))),
        label,
      );
    }
    case 'unit':
    case 'position': {
      const rows = await activeAppointments(prisma, actor, filters);
      return rows
        .filter((a) => matches(kind === 'unit' ? a.unit.name : a.position.name))
        .map((a) => toRow(a, statusOf(a), processOf(a)));
    }
    case 'quarter': {
      const rows = await activeAppointments(prisma, actor, filters);
      const quarter = (iso: string) =>
        `Quý ${Math.ceil(Number(iso.slice(5, 7)) / 3)}/${iso.slice(0, 4)}`;
      return rows
        .filter(
          (a) => toIso(a.endDate).startsWith(`${year}-`) && matches(quarter(toIso(a.endDate))),
        )
        .map((a) => toRow(a, statusOf(a), processOf(a)));
    }
    case 'month': {
      const [month] = query.value;
      const parts = /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(month ?? '');
      if (!parts) throw new AppError(400, 'VALIDATION_ERROR', 'Tháng không hợp lệ.');
      const from = `${parts[2]}-${parts[1]}-01`;
      const rows = await trendRows(prisma, actor, filters, from, addMonths(from, 1));
      return rows.map((a) =>
        toRow(
          a,
          appointmentStatusLabel({
            ...a,
            status: a.status === 'ENDED' ? 'ENDED' : 'ACTIVE',
            processing: false,
          }),
        ),
      );
    }
    case 'step': {
      const rows = await activeAppointments(prisma, actor, filters);
      return rows.flatMap((a) => {
        const c = a.cases[0];
        if (c?.status !== 'IN_PROGRESS' || !matches(`Bước ${c.currentStep}`)) return [];
        return [toRow(a, stepText(`Bước ${c.currentStep}`, c.currentStep), processOf(a))];
      });
    }
    case 'newInProgress':
    case 'newStep': {
      const cases = await prisma.case.findMany({
        where: await newInProgressWhere(prisma, actor, filters),
        include: caseInclude,
        orderBy: { id: 'asc' },
      });
      return cases
        .filter((c) => matches(newStepLabel(c.currentStep)))
        .map((c) => ({
          ...toRow(c.appointment, stepText(newStepLabel(c.currentStep), c.currentStep), {
            type: 'NEW',
            appointmentId: c.appointmentId,
          }),
          // Nhiệm kỳ của lần dự kiến chưa có thật.
          endDate: null,
        }));
    }
    case 'reappointed':
    case 'newCompleted': {
      const type = kind === 'reappointed' ? 'REAPPOINT' : 'NEW';
      const cases = await prisma.case.findMany({
        where: await completedWhere(prisma, actor, filters, type, year),
        include: caseInclude,
        orderBy: { id: 'desc' },
      });
      return cases.map((c) => {
        const decision = c.steps.find((s) => s.stepNo === 8);
        const number = [decision?.outputNumber, decision?.outputSymbol].filter(Boolean).join('/');
        const date = toIsoOrNull(decision?.outputDate ?? null);
        return {
          ...toRow(
            c.appointment,
            `Quyết định ${number}${date ? ` ngày ${formatVietnameseDate(date)}` : ''}`,
            { type, appointmentId: c.appointmentId },
          ),
          key: `c${c.id}`,
          endDate: toIsoOrNull(c.newEndDate),
        };
      });
    }
    case 'dossierMissing':
    case 'dossierExpired':
    case 'dossierExpiring': {
      if (!actor.permissions.has('reappointment:view')) {
        throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem quy trình bổ nhiệm.');
      }
      const states = DOSSIER_LIST_STATES[kind];
      const cases = await dossierCases(prisma, actor, filters, today);
      return cases
        .filter((c) => hasState(c.items, states))
        .map(({ row, items }) => ({
          ...toRow(row.appointment, dossierText(items, states), {
            type: row.type,
            appointmentId: row.appointmentId,
          }),
          endDate: row.type === 'NEW' ? null : toIso(row.appointment.endDate),
        }));
    }
  }
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const dateText = (iso: string | null) => (iso ? formatVietnameseDate(iso) : '');

function addListSheet(workbook: ExcelJS.Workbook, name: string, rows: DashboardListRow[]) {
  const sheet = workbook.addWorksheet(name);
  sheet.columns = [
    { header: 'STT', width: 6 },
    { header: 'Họ và tên', width: 28 },
    { header: 'Chức vụ', width: 30 },
    { header: 'Đơn vị', width: 34 },
    { header: 'Hết nhiệm kỳ', width: 15 },
    { header: 'Chi tiết', width: 60 },
  ];
  sheet.getRow(1).font = { bold: true };
  rows.forEach((r, i) =>
    sheet.addRow([i + 1, r.fullName, r.positionName, r.unitName, dateText(r.endDate), r.detail]),
  );
  sheet.getColumn(6).alignment = { wrapText: true, vertical: 'top' };
}

const toBuffer = async (workbook: ExcelJS.Workbook) =>
  Buffer.from(await workbook.xlsx.writeBuffer());

export function listWorkbook(rows: DashboardListRow[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addListSheet(workbook, 'Danh sách', rows);
  return toBuffer(workbook);
}

export function overviewWorkbook(
  data: DashboardOverview,
  rows: DashboardListRow[],
  filterText: string,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Tổng quan');
  sheet.getColumn(1).width = 48;
  sheet.getColumn(2).width = 16;
  sheet.getColumn(3).width = 16;
  const { cards, dossier } = data;
  sheet.addRows([
    ['Phạm vi', filterText],
    ['Số liệu lúc', new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })],
    [],
    ['Người giữ chức vụ', cards.total],
    ['Sắp hết nhiệm kỳ', cards.expiring],
    ['Tiếp tục thực hiện nhiệm vụ (quá hạn nhiệm kỳ)', cards.overdue],
    ['Thuộc diện kéo dài', cards.retirementClose],
    ['Đang bổ nhiệm lại', cards.inProgress],
    ['Đã bổ nhiệm lại trong năm', cards.reappointedThisYear],
    ['Đang bổ nhiệm mới', cards.newInProgress],
    ['Đã bổ nhiệm mới trong năm', cards.newThisYear],
    ...(dossier
      ? [
          ['Quy trình còn thiếu thành phần hồ sơ hoặc chưa ghi ngày lập', dossier.missing],
          ['Quy trình có giấy tờ hết hiệu lực', dossier.expired],
          ['Quy trình có giấy tờ sắp hết hiệu lực', dossier.expiring],
        ]
      : []),
  ]);
  const group = (title: string, items: { label: string; count: number }[]) => {
    sheet.addRow([]);
    sheet.addRow([title, 'Số lượng']).font = { bold: true };
    for (const i of items) sheet.addRow([i.label, i.count]);
  };
  group('Theo đơn vị (lượt bổ nhiệm)', data.byUnit);
  group('Theo chức vụ (lượt bổ nhiệm)', data.byPosition);
  group('Theo giới tính (người)', data.byGender);
  group('Theo độ tuổi (người)', data.byAge);
  group('Theo trình độ (người)', data.byQualification);
  group('Đang bổ nhiệm lại theo bước', data.bySteps);
  group('Đang bổ nhiệm mới theo bước', data.byNewSteps);
  sheet.addRow([]);
  sheet.addRow(['Hết nhiệm kỳ theo tháng', 'Tổng số', 'Đã giải quyết']).font = { bold: true };
  for (const p of data.trend) sheet.addRow([p.label, p.total, p.ended]);
  addListSheet(workbook, 'Đang giữ chức vụ', rows);
  return toBuffer(workbook);
}

export function timelineWorkbook(personName: string, items: TimelineItem[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Quá trình giữ chức vụ');
  sheet.columns = [6, 32, 34, 14, 14, 20, 16, 12, 34].map((width) => ({ width }));
  sheet.addRow([`Quá trình giữ chức vụ: ${personName}`]).font = { bold: true, size: 13 };
  sheet.addRow([
    'STT',
    'Chức vụ',
    'Đơn vị',
    'Từ ngày',
    'Đến ngày',
    'Số quyết định',
    'Ngày quyết định',
    'Kiêm nhiệm',
    'Trạng thái',
  ]).font = { bold: true };
  items.forEach((t, i) =>
    sheet.addRow([
      i + 1,
      t.positionName,
      t.unitName,
      dateText(t.startDate),
      dateText(t.endDate),
      [t.decisionNo, t.decisionSymbol].filter(Boolean).join('/'),
      dateText(t.decisionDate),
      t.concurrent ? 'Có' : '',
      t.statusLabel,
    ]),
  );
  return toBuffer(workbook);
}
