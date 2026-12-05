import './config/load-env.js';
import { createApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv(process.env);

// Kết nối CSDL được bổ sung cùng Prisma schema.
const app = createApp({
  pingDatabase: async () => {
    throw new Error('Chưa cấu hình cơ sở dữ liệu');
  },
});

app.listen(env.API_PORT, () => {
  console.log(`API đang chạy tại cổng ${env.API_PORT}`);
});
