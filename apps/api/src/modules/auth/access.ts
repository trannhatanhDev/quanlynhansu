import { PERMISSIONS, type RoleCode } from '@qlns/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';

const ADMIN_ONLY = new Set(
  PERMISSIONS.filter((p) => p.adminOnly).map((p) => `${p.resource}:${p.action}`),
);

/** Quyền hiệu lực = quyền của vai trò, ghi đè bởi phần chỉnh riêng của người dùng. */
export function resolvePermissions(
  roleCode: RoleCode,
  rolePermissions: readonly string[],
  overrides: readonly { code: string; allow: boolean }[],
): Set<string> {
  if (roleCode === 'ADMIN') return new Set(PERMISSIONS.map((p) => `${p.resource}:${p.action}`));
  const result = new Set(rolePermissions);
  for (const { code, allow } of overrides) {
    if (allow) result.add(code);
    else result.delete(code);
  }
  for (const code of ADMIN_ONLY) result.delete(code);
  return result;
}

/** Các đơn vị gốc cùng toàn bộ đơn vị con, cháu. */
export function expandUnits(
  roots: readonly number[],
  units: readonly { id: number; parentId: number | null }[],
): Set<number> {
  const result = new Set(roots);
  let size = 0;
  while (size !== result.size) {
    size = result.size;
    for (const unit of units) {
      if (unit.parentId !== null && result.has(unit.parentId)) result.add(unit.id);
    }
  }
  return result;
}

export async function loadUnitScope(
  prisma: PrismaClient,
  roleCode: RoleCode,
  managedUnitIds: number[],
): Promise<Set<number> | null> {
  if (roleCode === 'ADMIN') return null;
  const units = await prisma.unit.findMany({
    where: { deletedAt: null },
    select: { id: true, parentId: true },
  });
  return expandUnits(managedUnitIds, units);
}
