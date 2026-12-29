import { describe, expect, it } from 'vitest';
import { PERMISSIONS, defaultPermissionsFor } from './permissions.js';
import type { RoleCode } from './roles.js';

const codes = (role: RoleCode) =>
  defaultPermissionsFor(role)
    .map((p) => `${p.resource}:${p.action}`)
    .sort();

describe('quyền mặc định (mục 8.1)', () => {
  it('ADMIN có toàn bộ quyền', () => {
    expect(codes('ADMIN')).toHaveLength(PERMISSIONS.length);
  });

  it('Lãnh đạo', () => {
    expect(codes('MANAGER')).toEqual([
      'dashboard:view',
      'email_report:history',
      'file:export',
      'person:deactivate',
      'person:view',
      'planning:view',
      'reappointment:reopen',
      'reappointment:view',
    ]);
  });

  it('Chuyên viên', () => {
    expect(codes('SPECIALIST')).toEqual([
      'dashboard:view',
      'email_report:history',
      'email_report:send',
      'file:export',
      'person:delete',
      'person:view',
      'person:write',
      'planning:view',
      'reappointment:process',
      'reappointment:view',
    ]);
  });
});
