import '../../src/config/load-env.js';

export const TEST_DATABASE = 'qlns_test';
/** CSDL riêng của regression.dbtest.ts để hai file test chạy song song, không lẫn dữ liệu. */
export const REGRESSION_DATABASE = 'qlns_test_regression';

/** Chuỗi kết nối tới CSDL test, suy ra từ DATABASE_URL của môi trường phát triển. */
export function testDatabaseUrl(database = TEST_DATABASE): string {
  if (!process.env.DATABASE_URL) throw new Error('Thiếu DATABASE_URL trong .env');
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${database}`;
  return url.toString();
}
