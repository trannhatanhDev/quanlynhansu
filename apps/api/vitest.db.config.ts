import { defineConfig } from 'vitest/config';

/** Test tích hợp cần MySQL đang chạy (docker compose up -d mysql). */
export default defineConfig({
  test: {
    include: ['tests/db/**/*.dbtest.ts'],
    globalSetup: ['tests/db/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
