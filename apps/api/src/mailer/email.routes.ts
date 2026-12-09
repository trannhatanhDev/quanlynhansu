import {
  emailSettingsSchema,
  sendEmailReportSchema,
  type EmailLogItem,
  type EmailRecipient,
  type EmailReportPreview,
  type EmailSettings,
} from '@qlns/shared';
import { Router } from 'express';
import { AppError } from '../lib/app-error.js';
import { audit } from '../lib/audit.js';
import { actorOf, type AppContext } from '../lib/context.js';
import { requirePermission } from '../middleware/auth.js';
import {
  eligibleRecipients,
  loadEmailSettings,
  processQueue,
  scopeLabelFor,
  type StoredSnapshot,
} from './queue.js';
import { buildReportData, reportSubject } from './report.js';

/** Email báo cáo cho Lãnh đạo: xem trước, gửi, lịch sử, cấu hình và gửi thử. */
export function emailReportRoutes(context: AppContext): Router {
  const { prisma, mailer, appUrl } = context;
  const router = Router();

  router.get('/preview', requirePermission('email_report:send'), async (req, res) => {
    const actor = actorOf(req);
    const data = await buildReportData(
      prisma,
      actor,
      await scopeLabelFor(prisma, actor.userId, actor.unitScope),
    );
    const body: EmailReportPreview = {
      subject: reportSubject(data, false),
      recipients: await eligibleRecipients(prisma, actor.unitScope),
      data,
      mailerReady: !!mailer,
    };
    res.json(body);
  });

  router.post('/', requirePermission('email_report:send'), async (req, res) => {
    const actor = actorOf(req);
    if (!mailer) {
      throw new AppError(409, 'MAILER_NOT_CONFIGURED', 'Máy chủ chưa cấu hình gửi email.');
    }
    const input = sendEmailReportSchema.parse(req.body);
    const allowed = await eligibleRecipients(prisma, actor.unitScope);
    const recipients = input.recipientIds.map((id) => allowed.find((r) => r.id === id));
    if (recipients.some((r) => !r)) {
      throw new AppError(400, 'BAD_RECIPIENT', 'Có người nhận không hợp lệ hoặc ngoài phạm vi.');
    }
    // Chặn bấm đúp và gửi lặp trong thời gian cấu hình.
    const { resendBlockMinutes } = await loadEmailSettings(prisma);
    if (resendBlockMinutes > 0) {
      const recent = await prisma.emailLog.findFirst({
        where: {
          senderId: actor.userId,
          status: { not: 'FAILED' },
          createdAt: { gte: new Date(Date.now() - resendBlockMinutes * 60_000) },
        },
      });
      if (recent) {
        throw new AppError(
          409,
          'RESEND_BLOCKED',
          `Bạn vừa gửi báo cáo; đợi ${resendBlockMinutes} phút trước khi gửi lại.`,
        );
      }
    }
    const data = await buildReportData(
      prisma,
      actor,
      await scopeLabelFor(prisma, actor.userId, actor.unitScope),
    );
    const log = await prisma.emailLog.create({
      data: {
        senderId: actor.userId,
        recipients: recipients as EmailRecipient[] as never,
        subject: reportSubject(data, false),
        note: input.note || null,
        dataSnapshot: data as never,
      },
    });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'email_log',
      resourceId: String(log.id),
      detail: { recipients: recipients.length, alerts: data.alerts.length },
      ip: actor.ip,
    });
    // Gửi ngay thay vì chờ chu kỳ một phút; lỗi sẽ được thử lại.
    void processQueue({ prisma, mailer, appUrl }).catch(() => undefined);
    res.status(201).json({ id: log.id });
  });

  router.get('/', requirePermission('email_report:history'), async (_req, res) => {
    const logs = await prisma.emailLog.findMany({
      include: { sender: { select: { fullName: true } } },
      orderBy: { id: 'desc' },
      take: 100,
    });
    const items: EmailLogItem[] = logs.map((l) => {
      const snap = l.dataSnapshot as unknown as StoredSnapshot;
      return {
        id: l.id,
        senderName: l.sender.fullName,
        auto: !!snap.autoKey,
        recipients: l.recipients as unknown as EmailRecipient[],
        subject: l.subject,
        note: l.note,
        status: l.status,
        attempts: l.attempts,
        error: l.error,
        sentAt: l.sentAt?.toISOString() ?? null,
        createdAt: l.createdAt.toISOString(),
        alertCount: snap.alerts?.length ?? 0,
      };
    });
    res.json(items);
  });

  router.get('/settings', requirePermission('setting:manage'), async (_req, res) => {
    const body: EmailSettings = { ...(await loadEmailSettings(prisma)), mailerReady: !!mailer };
    res.json(body);
  });

  router.put('/settings', requirePermission('setting:manage'), async (req, res) => {
    const actor = actorOf(req);
    const v = emailSettingsSchema.parse(req.body);
    const entries: [string, unknown][] = [
      ['email_report.auto_enabled', v.autoEnabled],
      ['email_report.auto_frequency', v.autoFrequency],
      ['email_report.resend_block_minutes', v.resendBlockMinutes],
    ];
    for (const [key, value] of entries) {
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
      detail: { keys: entries.map(([k]) => k) },
      ip: actor.ip,
    });
    res.json({ ...v, mailerReady: !!mailer });
  });

  /** Gửi thử một thư ngắn tới email của chính người đang đăng nhập, báo lỗi nguyên văn nếu thất bại. */
  router.post('/test', requirePermission('setting:manage'), async (req, res) => {
    const actor = actorOf(req);
    if (!mailer) {
      throw new AppError(409, 'MAILER_NOT_CONFIGURED', 'Máy chủ chưa cấu hình gửi email.');
    }
    const user = await prisma.user.findUnique({ where: { id: actor.userId } });
    if (!user?.email) {
      throw new AppError(400, 'NO_EMAIL', 'Tài khoản của bạn chưa có địa chỉ email.');
    }
    try {
      await mailer.send({
        to: [user.email],
        subject: 'Gửi thử từ ứng dụng Quản lý bổ nhiệm',
        text: 'Máy chủ thư hoạt động bình thường.',
        html: '<p>Máy chủ thư hoạt động bình thường.</p>',
      });
    } catch (error) {
      throw new AppError(
        502,
        'MAIL_FAILED',
        `Gửi thử thất bại: ${error instanceof Error ? error.message : 'lỗi không rõ'}`,
      );
    }
    await audit(prisma, {
      userId: actor.userId,
      action: 'test',
      resource: 'email',
      ip: actor.ip,
    });
    res.json({ to: user.email });
  });

  return router;
}
