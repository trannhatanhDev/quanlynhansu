import type { RoleCode } from './roles.js';

type NonAdminRole = Exclude<RoleCode, 'ADMIN'>;

/** Bảng quyền mặc định theo CLAUDE.md mục 8.1. */
export interface PermissionDefinition {
  resource: string;
  action: string;
  name: string;
  /** Vai trò có quyền mặc định, ngoài ADMIN (ADMIN luôn có toàn bộ). */
  defaultRoles: readonly NonAdminRole[];
  /** Quyền không được gán cho vai trò hay người dùng khác ADMIN. */
  adminOnly?: boolean;
}

function permission(
  resource: string,
  action: string,
  name: string,
  defaultRoles: readonly NonAdminRole[] = [],
): PermissionDefinition {
  return { resource, action, name, defaultRoles };
}

const BOTH: readonly NonAdminRole[] = ['MANAGER', 'SPECIALIST'];

export const PERMISSIONS: readonly PermissionDefinition[] = [
  permission('dashboard', 'view', 'Xem dashboard, cảnh báo, quá trình giữ chức vụ', BOTH),
  permission('person', 'view', 'Xem hồ sơ cá nhân, minh chứng', BOTH),
  permission('person', 'write', 'Thêm, sửa, nhập Excel hồ sơ, minh chứng', ['SPECIALIST']),
  permission('person', 'deactivate', 'Ngừng sử dụng hồ sơ cá nhân', ['MANAGER']),
  permission('person', 'delete', 'Xoá hồ sơ cá nhân, lần bổ nhiệm', ['SPECIALIST']),
  permission('reappointment', 'view', 'Xem quy trình bổ nhiệm lại', BOTH),
  permission('reappointment', 'process', 'Xử lý bước, minh chứng, phiếu, tạo văn bản', [
    'SPECIALIST',
  ]),
  permission('reappointment', 'reopen', 'Mở lại bước, dừng hồ sơ', ['MANAGER']),
  permission('planning', 'view', 'Xem quy hoạch', BOTH),
  permission('planning', 'write', 'Thêm, sửa quy hoạch'),
  permission('file', 'export', 'Xuất Excel, tải file', BOTH),
  permission('email_report', 'send', 'Gửi email báo cáo', ['SPECIALIST']),
  permission('email_report', 'history', 'Xem lịch sử gửi email báo cáo', BOTH),
  permission('template', 'manage', 'Quản lý mẫu văn bản'),
  permission('catalog', 'manage', 'Quản lý danh mục'),
  permission('planning_term', 'manage', 'Quản lý nhiệm kỳ quy hoạch'),
  permission('setting', 'manage', 'Quản lý cấu hình'),
  permission('audit', 'view', 'Xem nhật ký hệ thống'),
  { ...permission('account', 'manage', 'Quản lý tài khoản, phân quyền'), adminOnly: true },
];

export function defaultPermissionsFor(role: RoleCode): readonly PermissionDefinition[] {
  if (role === 'ADMIN') return PERMISSIONS;
  return PERMISSIONS.filter((p) => p.defaultRoles.includes(role));
}
