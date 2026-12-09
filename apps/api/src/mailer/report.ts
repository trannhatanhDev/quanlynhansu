import {
  ALERT_FLAG_LABELS,
  ALERT_LEVEL_LABELS,
  formatVietnameseDate,
  type AlertRow,
  type EmailReportData,
} from '@qlns/shared';
import ExcelJS from 'exceljs';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { Actor } from '../lib/context.js';
import { todayIso } from '../lib/date.js';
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
  const [data, alerts] = await Promise.all([
    overview(prisma, actor, {}, today),
    alertRows(prisma, actor, {}, today),
  ]);
  return {
    snapshotAt: new Date().toISOString(),
    scopeLabel,
    cards: data.cards,
    steps: data.bySteps,
    // Chỉ các hồ sơ cần chú ý, gần hạn nhất lên trên.
    alerts: [...alerts].sort((a, b) => a.daysLeft - b.daysLeft),
  };
}

const levelText = (r: AlertRow) => (r.level ? ALERT_LEVEL_LABELS[r.level] : '');
const flagsText = (r: AlertRow) => r.flags.map((f) => ALERT_FLAG_LABELS[f]).join('; ');
const when = (iso: string) =>
  new Date(iso).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

export function reportSubject(data: EmailReportData, auto: boolean): string {
  const day = formatVietnameseDate(
    new Date(data.snapshotAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
  );
  const { overdue, expiring } = data.cards;
  return `${auto ? '[Tự động] ' : ''}Cảnh báo thời hạn bổ nhiệm ${day}: ${overdue} quá hạn, ${expiring} sắp hết nhiệm kỳ`;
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
  const steps = data.steps.map((s) => `${escape(s.label)}: <b>${s.count}</b>`).join(' · ');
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
    card('Quá hạn', c.overdue, '#d4291c') +
    card('Đang làm quy trình', c.inProgress, '#316aff') +
    card('Đã bổ nhiệm lại năm nay', c.reappointedThisYear, '#237a2f') +
    `</tr></table>` +
    `<div style="font-size:13px;margin-bottom:14px"><b>Tiến độ hồ sơ theo bước:</b> ${steps}</div>` +
    (data.alerts.length
      ? `<table style="border-collapse:collapse"><tr>` +
        ['Họ và tên', 'Chức vụ', 'Đơn vị', 'Hết nhiệm kỳ', 'Còn (ngày)', 'Mức cảnh báo', 'Tiến độ']
          .map((h) => `<th style="${head}">${h}</th>`)
          .join('') +
        `</tr>${rows}</table>`
      : `<p>Không có hồ sơ nào cần cảnh báo.</p>`) +
    (link
      ? `<p style="margin-top:14px"><a href="${escape(link)}">Mở ứng dụng Quản lý bổ nhiệm</a></p>`
      : '') +
    `<p style="color:#8c94a8;font-size:12px">Gửi bởi ${escape(opts.senderName)}. Chi tiết xem trong tệp Excel đính kèm. ` +
    `Thư không kèm hồ sơ minh chứng hay dữ liệu quy hoạch.</p></div>`;
  const text =
    `Cảnh báo thời hạn bổ nhiệm. Phạm vi: ${data.scopeLabel}. Chốt lúc ${when(data.snapshotAt)}.\n` +
    `Quá hạn: ${c.overdue}; sắp hết nhiệm kỳ: ${c.expiring}; đang làm quy trình: ${c.inProgress}.\n` +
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
    ['Quá hạn', data.cards.overdue],
    ['Đang làm quy trình', data.cards.inProgress],
    ['Đã bổ nhiệm lại năm nay', data.cards.reappointedThisYear],
    ['Gần tuổi nghỉ hưu', data.cards.retirementClose],
    [],
    ['Tiến độ theo bước', 'Số hồ sơ'],
    ...data.steps.map((s) => [s.label, s.count]),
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
  return Buffer.from(await book.xlsx.writeBuffer());
}
