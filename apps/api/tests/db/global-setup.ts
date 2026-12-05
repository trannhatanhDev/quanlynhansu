import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPrismaClient } from '../../src/lib/prisma.js';
import { TEST_DATABASE, testDatabaseUrl } from './database.js';

/** Tạo lại CSDL qlns_test từ đầu. Chỉ đụng tới CSDL này, không đụng dữ liệu phát triển. */
export default async function setup() {
  const url = testDatabaseUrl();
  const rootPassword = process.env.MYSQL_ROOT_PASSWORD;
  if (!rootPassword) throw new Error('Thiếu MYSQL_ROOT_PASSWORD trong .env');

  const rootUrl = new URL(url);
  rootUrl.username = 'root';
  rootUrl.password = rootPassword;
  rootUrl.pathname = '/mysql';
  const root = createPrismaClient(rootUrl.toString());
  const user = decodeURIComponent(new URL(url).username);
  await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS \`${TEST_DATABASE}\``);
  await root.$executeRawUnsafe(`CREATE DATABASE \`${TEST_DATABASE}\``);
  await root.$executeRawUnsafe(`GRANT ALL PRIVILEGES ON \`qlns\\_test\`.* TO '${user}'@'%'`);
  await root.$disconnect();

  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const env = {
    ...process.env,
    DATABASE_URL: url,
    NODE_ENV: 'test',
    SEED_DEMO_DATA: 'false',
    SEED_ADMIN_PASSWORD: 'MatKhauTest123',
  };
  execSync('pnpm exec prisma migrate deploy', { cwd, env, stdio: 'pipe' });
  execSync('pnpm exec tsx prisma/seed.ts', { cwd, env, stdio: 'pipe' });
}
