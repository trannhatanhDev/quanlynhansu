import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  formatVietnameseDate,
  RECENT_STEP_DAYS,
  REAPPOINT_STEPS,
  displayStepNo,
  type AlertRow,
  type EmailReportData,
  type RecentStep,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { Actor } from '../lib/context.js';
import { todayIso } from '../lib/date.js';
import { viewableWhere } from '../modules/persons/persons.service.js';
import { alertRows, overview } from '../modules/dashboard/dashboard.service.js';

const escape = (v: string | number) =>
  String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Chốt số liệu theo phạm vi đơn vị của người xem tại thời điểm gọi. */
export async function buildReportData(
  prisma: PrismaClient,
  actor: Actor,
  scopeLabel: string,
  today = todayIso(),
): Promise<EmailReportData> {
  const [data, alerts, recent] = await Promise.all([
    overview(prisma, actor, {}, today),
    alertRows(prisma, actor, {}, today),
    recentSteps(prisma, actor),
  ]);
  return {
    snapshotAt: new Date().toISOString(),
    scopeLabel,
    cards: data.cards,
    steps: data.bySteps,
    newSteps: data.byNewSteps,
    recentSteps: recent,
    // Chỉ các hồ sơ cần chú ý, gần hạn nhất lên trên.
    alerts: [...alerts].sort((a, b) => a.daysLeft - b.daysLeft),
  };
}

/** Các bước được tick Hoàn thành gần đây, trong phạm vi đơn vị của người xem. */
async function recentSteps(prisma: PrismaClient, actor: Actor): Promise<RecentStep[]> {
  const steps = await prisma.caseStep.findMany({
    where: {
      status: 'COMPLETED',
      doneAt: { gte: new Date(Date.now() - RECENT_STEP_DAYS * 86_400_000) },
      case: {
        deletedAt: null,
        appointment: { person: { AND: [viewableWhere(actor), { deactivatedAt: null }] } },
      },
    },
    include: {
      doneBy: { select: { fullName: true } },
      case: {
        include: { appointment: { include: { person: true, position: true, unit: true } } },
      },
    },
    orderBy: [{ doneAt: 'desc' }, { id: 'desc' }],
  });
  return steps.map((s) => ({
    caseType: s.case.type,
    fullName: s.case.appointment.person.fullName,
    positionName: s.case.appointment.position.name,
    unitName: s.case.appointment.unit.name,
    step: `Bước ${displayStepNo(s.case.type, s.stepNo)}: ${REAPPOINT_STEPS[s.stepNo - 1]?.name ?? ''}`,
    doneBy: s.doneBy?.fullName ?? '',
    doneAt: s.doneAt!.toISOString(),
  }));
}

/** Thân thư chỉ in chừng này bước, phần còn lại xem trong tệp Excel. */
const MAX_STEPS_IN_BODY = 30;
const CASE_TYPE_TEXT = { REAPPOINT: 'Bổ nhiệm lại', NEW: 'Bổ nhiệm mới' } as const;

const levelText = (r: AlertRow) => (r.level ? ALERT_LEVEL_LABELS[r.level] : '');
const flagsText = (r: AlertRow) => r.flags.map((f) => ALERT_FLAG_LABELS[f]).join('; ');
const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

export function reportSubject(data: EmailReportData, auto: boolean): string {
  const day = formatVietnameseDate(
    new Date(data.snapshotAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
  );
  const { overdue, expiring } = data.cards;
  return `${auto ? '[Tự động] ' : ''}Cảnh báo thời hạn bổ nhiệm ${day}: ${expiring} sắp hết nhiệm kỳ, ${overdue} tiếp tục thực hiện nhiệm vụ`;
}

export function renderReportHtml(
  data: EmailReportData,
  opts: { note?: string | null; appUrl?: string; senderName: string },
): { html: string; text: string } {
  const link = opts.appUrl ? `${opts.appUrl.replace(/\/$/, '')}/` : '';
  const cell = 'padding:6px 10px;border:1px solid #dfe3ec;font-size:13px;';
  const head = `${cell}background:#ecf2fd;text-align:left;`;
  const card = (label: string, value: number, color: string) =>
    `<td style="padding:10px 14px;border:1px solid #dfe3ec;text-align:center">` +
    `<div style="font-size:22px;font-weight:700;color:${color}">${value}</div>` +
    `<div style="font-size:12px;color:#5b667a">${escape(label)}</div></td>`;
  const c = data.cards;
  const rows = data.alerts
    .map(
      (r) =>
        `<tr><td style="${cell}">${escape(r.fullName)}</td><td style="${cell}">${escape(r.positionName)}</td>` +
        `<td style="${cell}">${escape(r.unitName)}</td><td style="${cell}">${formatVietnameseDate(r.endDate)}</td>` +
        `<td style="${cell}">${r.daysLeft < 0 ? `quá ${-r.daysLeft}` : r.daysLeft}</td>` +
        `<td style="${cell}">${escape([levelText(r), flagsText(r)].filter(Boolean).join('; '))}</td>` +
        `<td style="${cell}">${r.currentStep ? `Bước ${r.currentStep}` : 'Chưa mở quy trình'}</td></tr>`,
    )
    .join('');
  const stepText = (steps: { label: string; count: number }[]) =>
    steps.map((s) => `${escape(s.label)}: <b>${s.count}</b>`).join(' · ');
  const recent = data.recentSteps;
  const shown = recent?.slice(0, MAX_STEPS_IN_BODY) ?? [];
  const recentHtml = !recent
    ? ''
    : `<h3 style="font-size:15px;margin:16px 0 6px">Bước hoàn thành trong ${RECENT_STEP_DAYS} ngày qua</h3>` +
      (shown.length
        ? `<table style="border-collapse:collapse"><tr>` +
          ['Thời điểm', 'Quy trình', 'Họ và tên', 'Chức vụ, đơn vị', 'Bước', 'Người tick']
            .map((h) => `<th style="${head}">${h}</th>`)
            .join('') +
          `</tr>` +
          shown
            .map(
              (r) =>
                `<tr>` +
                [
                  when(r.doneAt),
                  CASE_TYPE_TEXT[r.caseType],
                  r.fullName,
                  `${r.positionName}, ${r.unitName}`,
                  r.step,
                  r.doneBy,
                ]
                  .map((v) => `<td style="${cell}">${escape(v)}</td>`)
                  .join('') +
                `</tr>`,
            )
            .join('') +
          `</table>` +
          (recent.length > shown.length
            ? `<p style="font-size:13px;margin:6px 0">Còn ${recent.length - shown.length} bước khác trong tệp Excel.</p>`
            : '')
        : `<p style="font-size:13px;margin:6px 0">Không có bước nào được hoàn thành.</p>`);
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;color:#0c243c;max-width:900px">` +
    `<h2 style="margin:0 0 4px">Cảnh báo thời hạn bổ nhiệm</h2>` +
    `<div style="color:#5b667a;font-size:13px;margin-bottom:12px">Phạm vi: ${escape(data.scopeLabel)}. ` +
    `Số liệu chốt lúc ${escape(when(data.snapshotAt))}.</div>` +
    (opts.note
      ? `<p style="background:#f8f9fc;padding:10px;border-left:3px solid #316aff;white-space:pre-wrap">${escape(opts.note)}</p>`
      : '') +
    `<table style="border-collapse:collapse;margin-bottom:14px"><tr>` +
    card('Đang giữ chức vụ', c.total, '#0c243c') +
    card('Sắp hết nhiệm kỳ', c.expiring, '#e8710a') +
    card('Tiếp tục thực hiện nhiệm vụ', c.overdue, '#c81e1e') +
    card('Đang bổ nhiệm lại', c.inProgress, '#1d4ed8') +
    card('Đã bổ nhiệm lại năm nay', c.reappointedThisYear, '#237a2f') +
    (c.newInProgress === undefined
      ? ''
      : card('Đang bổ nhiệm mới', c.newInProgress, '#7a2fc0') +
        card('Đã bổ nhiệm mới năm nay', c.newThisYear ?? 0, '#237a2f')) +
    `</tr></table>` +
    `<div style="font-size:13px;margin-bottom:6px"><b>Bổ nhiệm lại theo bước:</b> ${stepText(data.steps)}</div>` +
    (data.newSteps
      ? `<div style="font-size:13px;margin-bottom:6px"><b>Bổ nhiệm mới theo bước:</b> ${stepText(data.newSteps)}</div>`
      : '') +
    recentHtml +
    `<h3 style="font-size:15px;margin:16px 0 6px">Hồ sơ cần cảnh báo</h3>` +
    (data.alerts.length
      ? `<table style="border-collapse:collapse"><tr>` +
        ['Họ và tên', 'Chức vụ', 'Đơn vị', 'Hết nhiệm kỳ', 'Còn (ngày)', 'Mức cảnh báo', 'Tiến độ']
          .map((h) => `<th style="${head}">${h}</th>`)
          .join('') +
        `</tr>${rows}</table>`
      : `<p>Không có hồ sơ nào cần cảnh báo.</p>`) +
    (link
      ? `<p style="margin-top:14px"><a href="${escape(link)}">Mở ứng dụng Quản lý nhân sự</a></p>`
      : '') +
    `<p style="color:#8c94a8;font-size:12px">Gửi bởi ${escape(opts.senderName)}. Chi tiết xem trong tệp Excel đính kèm. ` +
    `Thư không kèm hồ sơ minh chứng hay dữ liệu quy hoạch.</p></div>`;
  const text =
    `Cảnh báo thời hạn bổ nhiệm. Phạm vi: ${data.scopeLabel}. Chốt lúc ${when(data.snapshotAt)}.\n` +
    `Sắp hết nhiệm kỳ: ${c.expiring}; tiếp tục thực hiện nhiệm vụ: ${c.overdue}; đang bổ nhiệm lại: ${c.inProgress}; đang bổ nhiệm mới: ${c.newInProgress ?? 0}.\n` +
    (shown.length
      ? `Bước hoàn thành trong ${RECENT_STEP_DAYS} ngày qua:\n` +
        shown
          .map((r) => `- ${when(r.doneAt)}: ${r.fullName}, ${r.step}, ${r.doneBy} tick\n`)
          .join('') +
        `Hồ sơ cần cảnh báo:\n`
      : '') +
    data.alerts
      .map(
        (r) =>
          `- ${r.fullName}, ${r.positionName}, ${r.unitName}: hết ${formatVietnameseDate(r.endDate)} (${levelText(r)})`,
      )
      .join('\n');
  return { html, text };
}

export async function buildReportExcel(data: EmailReportData): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sum = book.addWorksheet('Tổng quan');
  sum.addRows([
    ['Phạm vi', data.scopeLabel],
    ['Chốt số liệu lúc', when(data.snapshotAt)],
    [],
    ['Đang giữ chức vụ', data.cards.total],
    ['Sắp hết nhiệm kỳ', data.cards.expiring],
    ['Tiếp tục thực hiện nhiệm vụ', data.cards.overdue],
    ['Đang bổ nhiệm lại', data.cards.inProgress],
    ['Đã bổ nhiệm lại năm nay', data.cards.reappointedThisYear],
    ...(data.cards.newInProgress === undefined
      ? []
      : [
          ['Đang bổ nhiệm mới', data.cards.newInProgress],
          ['Đã bổ nhiệm mới năm nay', data.cards.newThisYear ?? 0],
        ]),
    ['Thuộc diện kéo dài', data.cards.retirementClose],
    [],
    ['Bổ nhiệm lại theo bước', 'Số hồ sơ'],
    ...data.steps.map((s) => [s.label, s.count]),
    ...(data.newSteps
      ? [
          [],
          ['Bổ nhiệm mới theo bước', 'Số hồ sơ'],
          ...data.newSteps.map((s) => [s.label, s.count]),
        ]
      : []),
  ]);
  sum.getColumn(1).width = 30;
  sum.getColumn(2).width = 40;
  const sheet = book.addWorksheet('Cảnh báo');
  sheet.columns = [
    { header: 'STT', key: 'n', width: 6 },
    { header: 'Họ và tên', key: 'name', width: 28 },
    { header: 'Chức vụ', key: 'pos', width: 28 },
    { header: 'Đơn vị', key: 'unit', width: 34 },
    { header: 'Ngày hết nhiệm kỳ', key: 'end', width: 18 },
    { header: 'Số ngày còn lại', key: 'left', width: 16 },
    { header: 'Mức cảnh báo', key: 'level', width: 22 },
    { header: 'Cờ', key: 'flags', width: 30 },
    { header: 'Bước hiện tại', key: 'step', width: 16 },
    { header: 'Trạng thái', key: 'status', width: 28 },
  ];
  sheet.getRow(1).font = { bold: true };
  data.alerts.forEach((r, i) =>
    sheet.addRow({
      n: i + 1,
      name: r.fullName,
      pos: r.positionName,
      unit: r.unitName,
      end: formatVietnameseDate(r.endDate),
      left: r.daysLeft,
      level: levelText(r),
      flags: flagsText(r),
      step: r.currentStep ? `Bước ${r.currentStep}` : '',
      status: r.statusLabel,
    }),
  );
  if (data.recentSteps) {
    const steps = book.addWorksheet('Bước vừa hoàn thành');
    steps.columns = [
      { header: 'STT', width: 6 },
      { header: 'Thời điểm', width: 22 },
      { header: 'Quy trình', width: 16 },
      { header: 'Họ và tên', width: 28 },
      { header: 'Chức vụ', width: 28 },
      { header: 'Đơn vị', width: 34 },
      { header: 'Bước', width: 40 },
      { header: 'Người tick', width: 28 },
    ];
    steps.getRow(1).font = { bold: true };
    data.recentSteps.forEach((r, i) =>
      steps.addRow([
        i + 1,
        when(r.doneAt),
        CASE_TYPE_TEXT[r.caseType],
        r.fullName,
        r.positionName,
        r.unitName,
        r.step,
        r.doneBy,
      ]),
    );
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}
