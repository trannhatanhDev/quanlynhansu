import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const API_ROOT = fileURLToPath(new URL('../..', import.meta.url));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().startsWith('mysql://', 'phải là chuỗi kết nối mysql://'),
  STORAGE_DIR: z
    .string()
    .min(1)
    .default('../../storage')
    .transform((dir) => (isAbsolute(dir) ? dir : resolve(API_ROOT, dir))),
  /** Lệnh LibreOffice dùng chuyển PDF/A. */
  SOFFICE_PATH: z.string().min(1).default('soffice'),
  /** Bật khi web chạy qua HTTPS. */
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** Số lớp proxy trước API: 1 = nginx của web; 2 = thêm Caddy hoặc proxy HTTPS khác phía trước. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /** Máy chủ thư SMTP; bỏ trống thì chưa gửi được email. */
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  /** true = TLS ngay khi kết nối (cổng 465); false = STARTTLS nếu máy chủ hỗ trợ. */
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  /** Địa chỉ người gửi, ví dụ: Quản lý nhân sự <no-reply@truong.edu.vn>. */
  MAIL_FROM: z.string().default(''),
  /** Soạn thảo Word trên web (ONLYOFFICE): khóa JWT dùng chung với Document Server; bỏ trống = tắt. */
  ONLYOFFICE_JWT_SECRET: z.string().default(''),
  /** Địa chỉ nội bộ của Document Server (trong Docker: http://onlyoffice). */
  ONLYOFFICE_URL: z.string().default('http://onlyoffice'),
  /** Địa chỉ API mà Document Server dùng lấy file, gửi callback (trong Docker: http://web). */
  EDITOR_BASE_URL: z.string().default('http://web'),
  /** Địa chỉ web để đặt link trong email, ví dụ https://appv9.com. */
  APP_URL: z.string().default(''),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `- ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Cấu hình môi trường không hợp lệ:\n${details}`);
  }
  return result.data;
}
