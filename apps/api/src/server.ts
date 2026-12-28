import './config/load-env.js';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createLibreOfficeConverter } from './documents/pdf.js';
import { startAlertScheduler } from './modules/notifications/notifications.service.js';
import { createPrismaClient } from './lib/prisma.js';
import { createSmtpMailer } from './mailer/mailer.js';
import { startEmailWorker } from './mailer/queue.js';

const env = parseEnv(process.env);
const prisma = createPrismaClient(env.DATABASE_URL);

const mailer = createSmtpMailer(env);
const app = createApp({
  context: {
    mailer,
    appUrl: env.APP_URL,
    editor: env.ONLYOFFICE_JWT_SECRET
      ? {
          baseUrl: env.EDITOR_BASE_URL.replace(/\/$/, ''),
          internalUrl: env.ONLYOFFICE_URL.replace(/\/$/, ''),
          jwtSecret: env.ONLYOFFICE_JWT_SECRET,
        }
      : undefined,
    prisma,
    storageDir: env.STORAGE_DIR,
    cookieSecure: env.COOKIE_SECURE,
    pdfConverter: createLibreOfficeConverter(env.SOFFICE_PATH),
  },
  pingDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  proxyHops: env.TRUST_PROXY_HOPS,
});

startAlertScheduler(prisma);
startEmailWorker({ prisma, mailer, appUrl: env.APP_URL });

const server = app.listen(env.API_PORT, () => {
  console.log(`API đang chạy tại cổng ${env.API_PORT}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      void prisma.$disconnect().then(() => process.exit(0));
    });
  });
}
