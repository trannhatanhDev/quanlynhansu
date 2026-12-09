import nodemailer from 'nodemailer';
import type { Env } from '../config/env.js';

export interface MailMessage {
  to: string[];
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: Buffer }[];
}

/** Lớp gửi thư thay được (SMTP, Microsoft Graph, giả lập khi thử). Ném lỗi nếu máy chủ thư không nhận. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Không có SMTP_HOST thì trả undefined: giao diện báo "chưa cấu hình" thay vì gửi hỏng. */
export function createSmtpMailer(env: Env): Mailer | undefined {
  if (!env.SMTP_HOST) return undefined;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  const from = env.MAIL_FROM || env.SMTP_USER || 'no-reply@localhost';
  return {
    async send(message) {
      await transport.sendMail({ from, ...message });
    },
  };
}
