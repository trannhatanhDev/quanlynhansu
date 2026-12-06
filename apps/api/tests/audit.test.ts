import { describe, expect, it } from 'vitest';
import { redact } from '../src/lib/audit.js';

describe('che dữ liệu nhạy cảm trong nhật ký', () => {
  it('ẩn mật khẩu, mã băm, token, số CCCD ở mọi cấp', () => {
    expect(
      redact({
        username: 'a',
        password: 'x',
        newPassword: 'y',
        passwordHash: 'z',
        nationalId: '001099012345',
        nested: { token: 't', items: [{ cccd: '1', ok: 2 }] },
      }),
    ).toEqual({
      username: 'a',
      password: '[đã ẩn]',
      newPassword: '[đã ẩn]',
      passwordHash: '[đã ẩn]',
      nationalId: '[đã ẩn]',
      nested: { token: '[đã ẩn]', items: [{ cccd: '[đã ẩn]', ok: 2 }] },
    });
  });

  it('giữ nguyên giá trị thường, xử lý rỗng', () => {
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeNull();
    expect(redact({ stepNo: 3, reason: 'Nhập nhầm', ok: true })).toEqual({
      stepNo: 3,
      reason: 'Nhập nhầm',
      ok: true,
    });
  });
});
