import '../../src/config/load-env.js';

export const TEST_DATABASE = 'qlns_test';

/** Chuỗi kết nối tới CSDL test, suy ra từ DATABASE_URL của môi trường phát triển. */
export function testDatabaseUrl(): string {
  if (!process.env.DATABASE_URL) throw new Error('Thiếu DATABASE_URL trong .env');
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${TEST_DATABASE}`;
  return url.toString();
}
