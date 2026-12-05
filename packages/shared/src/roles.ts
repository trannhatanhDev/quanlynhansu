export const ROLE_CODES = ['ADMIN', 'MANAGER', 'SPECIALIST'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_NAMES: Record<RoleCode, string> = {
  ADMIN: 'Quản trị hệ thống',
  MANAGER: 'Trưởng phòng',
  SPECIALIST: 'Chuyên viên quản lý nhân sự',
};
