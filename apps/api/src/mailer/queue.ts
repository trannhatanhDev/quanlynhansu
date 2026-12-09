import type { EmailRecipient, EmailReportData } from '@qlns/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { todayIso } from '../lib/date.js';
import { expandUnits } from '../modules/auth/access.js';
import type { Actor } from '../lib/context.js';
import type { Mailer } from './mailer.js';
import { buildReportData, buildReportExcel, renderReportHtml, reportSubject } from './report.js';

export const MAX_ATTEMPTS = 3;
/** Chờ giữa các lần thử lại: 2 phút, rồi 10 phút. */
const RETRY_DELAY_MS = [2 * 60_000, 10 * 60_000];

/** Phần mở rộng lưu trong data_snapshot của thư gửi tự động. */
export type StoredSnapshot = EmailReportData & { autoKey?: string };

export interface WorkerDeps {
  prisma: PrismaClient;
  mailer: Mailer | undefined;
  appUrl?: string;
}

/** Lãnh đạo đang hoạt động, có email, phụ trách đơn vị trong phạm vi (null = toàn bộ). */
export async function eligibleRecipients(
  prisma: PrismaClient,
  scope: Set<number> | null,
): Promise<EmailRecipient[]> {
  const [managers, units] = await Promise.all([
    prisma.user.findMany({
      where: { active: true, deletedAt: null, role: { code: 'MANAGER' }, email: { not: '' } },
      include: { managedUnits: { where: { deletedAt: null } } },
      orderBy: { fullName: 'asc' },
    }),
    prisma.unit.findMany({ where: { deletedAt: null }, select: { id: true, parentId: true } }),
  ]);
  return managers
    .filter((m) => {
      if (scope === null) return true;
      const own = expandUnits(
        m.managedUnits.map((x) => x.unitId),
        units,
      );
      return [...own].some((id) => scope.has(id));
    })
    .map((m) => ({ id: m.id, fullName: m.fullName, email: m.email }));
}

/** Tên phạm vi in trong email: các đơn vị người gửi phụ trách, hoặc toàn bộ. */
export async function scopeLabelFor(
  prisma: PrismaClient,
  userId: number,
  scope: Set<number> | null,
): Promise<string> {
  if (scope === null) return 'Toàn bộ đơn vị';
  const managed = await prisma.userUnit.findMany({
    where: { userId, deletedAt: null },
    include: { unit: true },
  });
  const names = managed.map((m) => m.unit.name);
  return names.length ? names.join(', ') : 'Đơn vị được phụ trách';
}

/** Gửi từng thư đang chờ; lỗi thì hẹn thử lại, quá số lần thì đánh dấu thất bại. */
export async function processQueue({ prisma, mailer, appUrl }: WorkerDeps, now = new Date()) {
  if (!mailer) return 0;
  const due = await prisma.emailLog.findMany({
    where: {
      status: 'QUEUED',
      OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
    },
    include: { sender: true },
    orderBy: { id: 'asc' },
    take: 20,
  });
  let sent = 0;
  for (const log of due) {
    // Nhận việc bằng cập nhật có điều kiện để hai tiến trình không gửi trùng.
    const claimed = await prisma.emailLog.updateMany({
      where: { id: log.id, status: 'QUEUED' },
      data: { status: 'SENDING' },
    });
    if (claimed.count === 0) continue;
    const data = log.dataSnapshot as unknown as StoredSnapshot;
    const recipients = log.recipients as unknown as EmailRecipient[];
    try {
      const { html, text } = renderReportHtml(data, {
        note: log.note,
        appUrl,
        senderName: data.autoKey ? 'hệ thống (tự động)' : log.sender.fullName,
      });
      await mailer.send({
        to: recipients.map((r) => r.email),
        subject: log.subject,
        html,
        text,
        attachments: [
          {
            filename: `canh-bao-bo-nhiem-${data.snapshotAt.slice(0, 10)}.xlsx`,
            content: await buildReportExcel(data),
          },
        ],
      });
      await prisma.emailLog.update({
        where: { id: log.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          attempts: log.attempts + 1,
          error: null,
          nextAttemptAt: null,
        },
      });
      sent++;
    } catch (error) {
      const attempts = log.attempts + 1;
      const retry = attempts < MAX_ATTEMPTS;
      await prisma.emailLog.update({
        where: { id: log.id },
        data: {
          status: retry ? 'QUEUED' : 'FAILED',
          attempts,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
          nextAttemptAt: retry
            ? new Date(Date.now() + (RETRY_DELAY_MS[attempts - 1] ?? 600_000))
            : null,
        },
      });
    }
  }
  return sent;
}

export interface AutoSettings {
  autoEnabled: boolean;
  autoFrequency: 'DAILY' | 'WEEKLY';
}

export async function loadEmailSettings(prisma: PrismaClient) {
  const rows = await prisma.setting.findMany({
    where: {
      key: {
        in: [
          'email_report.auto_enabled',
          'email_report.auto_frequency',
          'email_report.resend_block_minutes',
        ],
      },
    },
  });
  const get = (key: string) => rows.find((r) => r.key === key)?.value;
  return {
    autoEnabled: get('email_report.auto_enabled') === true,
    autoFrequency: (get('email_report.auto_frequency') === 'WEEKLY' ? 'WEEKLY' : 'DAILY') as
      'DAILY' | 'WEEKLY',
    resendBlockMinutes: Number(get('email_report.resend_block_minutes') ?? 5),
  };
}

/**
 * Xếp hàng thư tự động: mỗi Lãnh đạo một thư, chỉ trong phạm vi của họ và chỉ khi có hồ sơ cần
 * cảnh báo. Mỗi người tối đa một thư mỗi ngày (khoá autoKey), chạy lặp là an toàn.
 */
export async function enqueueAutoReports(prisma: PrismaClient, today = todayIso()) {
  const settings = await loadEmailSettings(prisma);
  if (!settings.autoEnabled) return 0;
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  if (settings.autoFrequency === 'WEEKLY' && weekday !== 1) return 0;
  const sender = await prisma.user.findFirst({
    where: { active: true, deletedAt: null, role: { code: 'ADMIN' } },
    orderBy: { id: 'asc' },
  });
  if (!sender) return 0;
  const [managers, units] = await Promise.all([
    prisma.user.findMany({
      where: { active: true, deletedAt: null, role: { code: 'MANAGER' }, email: { not: '' } },
      include: { managedUnits: { where: { deletedAt: null }, include: { unit: true } } },
    }),
    prisma.unit.findMany({ where: { deletedAt: null }, select: { id: true, parentId: true } }),
  ]);
  let queued = 0;
  for (const m of managers) {
    if (m.managedUnits.length === 0) continue;
    const autoKey = `${today}:${m.id}`;
    const exists = await prisma.emailLog.findFirst({
      where: { dataSnapshot: { path: '$.autoKey', equals: autoKey } },
      select: { id: true },
    });
    if (exists) continue;
    const scope = expandUnits(
      m.managedUnits.map((x) => x.unitId),
      units,
    );
    const actor = { userId: m.id, unitScope: scope } as unknown as Actor;
    const data = await buildReportData(
      prisma,
      actor,
      m.managedUnits.map((x) => x.unit.name).join(', '),
      today,
    );
    if (data.alerts.length === 0) continue;
    const snapshot: StoredSnapshot = { ...data, autoKey };
    await prisma.emailLog.create({
      data: {
        senderId: sender.id,
        recipients: [{ id: m.id, fullName: m.fullName, email: m.email }],
        subject: reportSubject(data, true),
        dataSnapshot: snapshot as never,
      },
    });
    queued++;
  }
  return queued;
}

/** Chạy mỗi phút: gửi thư chờ; mỗi 30 phút xét thư tự động (từ 7 giờ sáng). */
export function startEmailWorker(deps: WorkerDeps) {
  let lastAuto = 0;
  const tick = async () => {
    try {
      // Thư kẹt ở "đang gửi" quá 10 phút (API khởi động lại giữa chừng) trở lại hàng đợi.
      await deps.prisma.emailLog.updateMany({
        where: { status: 'SENDING', updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } },
        data: { status: 'QUEUED' },
      });
      if (deps.mailer && Date.now() - lastAuto > 30 * 60_000 && new Date().getHours() >= 7) {
        lastAuto = Date.now();
        await enqueueAutoReports(deps.prisma);
      }
      await processQueue(deps);
    } catch (error) {
      console.error('Gửi email lỗi:', error);
    }
  };
  setTimeout(() => void tick(), 20_000).unref();
  setInterval(() => void tick(), 60_000).unref();
}
