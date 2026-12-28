import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { REGRESSION_DATABASE, TEST_DATABASE, testDatabaseUrl } from './database.js';

const run = promisify(exec);

/** Tạo lại các CSDL test từ đầu. Chỉ đụng tới các CSDL này, không đụng dữ liệu phát triển. */
export default async function setup() {
  await Promise.all([TEST_DATABASE, REGRESSION_DATABASE].map(recreate));
}

async function recreate(database: string) {
  const url = testDatabaseUrl(database);
  const rootPassword = process.env.MYSQL_ROOT_PASSWORD;
  if (!rootPassword) throw new Error('Thiếu MYSQL_ROOT_PASSWORD trong .env');

  const rootUrl = new URL(url);
  rootUrl.username = 'root';
  rootUrl.password = rootPassword;
  rootUrl.pathname = '/mysql';
  const root = createPrismaClient(rootUrl.toString());
  const user = decodeURIComponent(new URL(url).username);
  const pattern = database.replaceAll('_', '\\_');
  await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${database}\``);
  await root.$executeRawUnsafe(`CREATE DATABASE \`${database}\``);
  await root.$executeRawUnsafe(`GRANT ALL PRIVILEGES ON \`${pattern}\`.* TO '${user}'@'%'`);
  await root.$disconnect();

  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const env = {
    ...process.env,
    DATABASE_URL: url,
    NODE_ENV: 'test',
    SEED_DEMO_DATA: 'false',
    SEED_ADMIN_PASSWORD: 'MatKhauTest123',
  };
  await run('pnpm exec prisma migrate deploy', { cwd, env });
  await run('pnpm exec tsx prisma/seed.ts', { cwd, env });
}
