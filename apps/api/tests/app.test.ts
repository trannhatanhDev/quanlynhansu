import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnv } from '../src/config/env.js';

const up = createApp({ pingDatabase: async () => {} });
const down = createApp({
  pingDatabase: async () => {
    throw new Error('mất kết nối');
  },
});

describe('API', () => {
  it('health trả 200 khi CSDL hoạt động', async () => {
    const res = await request(up).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', database: 'up' });
  });

  it('health trả 503 khi mất CSDL', async () => {
    const res = await request(down).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'degraded', database: 'down' });
  });

  it('đường dẫn lạ trả lỗi tiếng Việt', async () => {
    const res = await request(up).get('/api/khong-co');
    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Không tìm thấy đường dẫn yêu cầu.');
  });

  it('JSON sai trả 400', async () => {
    const res = await request(up)
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{sai');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_JSON');
  });
});

describe('cấu hình môi trường', () => {
  it('báo lỗi khi thiếu DATABASE_URL', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });
});
