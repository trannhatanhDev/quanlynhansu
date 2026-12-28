import { defineConfig } from 'vitest/config';

/** Test tích hợp cần MySQL đang chạy (docker compose up -d mysql). */
export default defineConfig({
  test: {
    include: ['tests/db/**/*.dbtest.ts'],
    globalSetup: ['tests/db/global-setup.ts'],
    // Mỗi file dùng một CSDL riêng nên chạy song song được.
    maxWorkers: 2,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
