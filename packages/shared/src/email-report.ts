import { z } from 'zod';
import type { AlertRow } from './deadlines.js';

/** Số liệu chốt tại thời điểm gửi; lưu nguyên vào lịch sử để tái tạo nội dung. */
export interface EmailReportData {
  /** ISO, thời điểm chốt số liệu. */
  snapshotAt: string;
  scopeLabel: string;
  cards: {
    total: number;
    expiring: number;
    overdue: number;
    inProgress: number;
    reappointedThisYear: number;
    retirementClose: number;
  };
  /** Số hồ sơ đang xử lý theo bước 1–8. */
  steps: { label: string; count: number }[];
  alerts: AlertRow[];
}

export interface EmailRecipient {
  id: number;
  fullName: string;
  email: string;
}

export interface EmailReportPreview {
  subject: string;
  recipients: EmailRecipient[];
  data: EmailReportData;
  /** false: máy chủ chưa cấu hình SMTP nên chưa gửi được. */
  mailerReady: boolean;
}

export const EMAIL_STATUS_LABELS = {
  QUEUED: 'Chờ gửi',
  SENDING: 'Đang gửi',
  SENT: 'Đã gửi',
  FAILED: 'Thất bại',
} as const;

export interface EmailLogItem {
  id: number;
  senderName: string;
  auto: boolean;
  recipients: EmailRecipient[];
  subject: string;
  note: string | null;
  status: keyof typeof EMAIL_STATUS_LABELS;
  attempts: number;
  error: string | null;
  sentAt: string | null;
  createdAt: string;
  alertCount: number;
}

export const sendEmailReportSchema = z.object({
  recipientIds: z.array(z.number().int().positive()).min(1, 'Chọn ít nhất một người nhận').max(50),
  note: z.string().trim().max(1000).optional(),
});
export type SendEmailReportInput = z.infer<typeof sendEmailReportSchema>;

export const EMAIL_AUTO_FREQUENCIES = { DAILY: 'Hằng ngày', WEEKLY: 'Mỗi thứ Hai' } as const;

export const emailSettingsSchema = z.object({
  autoEnabled: z.boolean(),
  autoFrequency: z.enum(['DAILY', 'WEEKLY']),
  resendBlockMinutes: z.number().int().min(0).max(1440),
});
export type EmailSettings = z.infer<typeof emailSettingsSchema> & {
  /** Máy chủ đã có cấu hình SMTP (không lộ thông tin đăng nhập). */
  mailerReady: boolean;
};
