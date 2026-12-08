export const ROLE_CODES = ['ADMIN', 'MANAGER', 'SPECIALIST'] as const;
export type RoleCode = (typeof ROLE_CODES)[number];

export const ROLE_NAMES: Record<RoleCode, string> = {
  ADMIN: 'Quản trị',
  MANAGER: 'Lãnh đạo',
  SPECIALIST: 'Chuyên viên',
};
