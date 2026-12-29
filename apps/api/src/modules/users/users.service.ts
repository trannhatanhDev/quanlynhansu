import {
  PERMISSIONS,
  type CreateUserInput,
  type RoleCode,
  type UpdateUserInput,
  type UserDto,
  type UserPermissionDto,
} from '@qlns/shared';
import argon2 from 'argon2';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import type { Actor } from '../../lib/context.js';
import { resolvePermissions } from '../auth/access.js';
import { clearAttempts, lockedUsernames } from '../auth/login-attempts.js';
import { revokeSessions } from '../auth/session.js';

const include = {
  role: true,
  managedUnits: { where: { deletedAt: null } },
} satisfies Prisma.UserInclude;
type UserRow = Prisma.UserGetPayload<{ include: typeof include }>;

const toDto = (user: UserRow, locked: Set<string>): UserDto => ({
  id: user.id,
  username: user.username,
  fullName: user.fullName,
  email: user.email,
  roleCode: user.role.code as RoleCode,
  unitId: user.unitId,
  managedUnitIds: user.managedUnits.map((u) => u.unitId),
  active: user.active,
  locked: locked.has(user.username.toLowerCase()),
});

const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản.');

async function assertUnique(prisma: PrismaClient, email: string, username?: string, id?: number) {
  const clash = await prisma.user.findFirst({
    where: {
      OR: [{ email }, ...(username ? [{ username }] : [])],
      ...(id && { id: { not: id } }),
    },
  });
  if (clash) throw new AppError(409, 'DUPLICATE', 'Tên đăng nhập hoặc email đã được dùng.');
}

async function assertUnitsExist(prisma: PrismaClient, ids: (number | null)[]) {
  const wanted = [...new Set(ids.filter((v): v is number => v !== null))];
  const found = await prisma.unit.count({ where: { id: { in: wanted }, deletedAt: null } });
  if (found !== wanted.length) {
    throw new AppError(400, 'UNKNOWN_UNIT', 'Đơn vị không tồn tại.');
  }
}

async function setManagedUnits(tx: Prisma.TransactionClient, userId: number, unitIds: number[]) {
  await tx.userUnit.updateMany({
    where: { userId, deletedAt: null, unitId: { notIn: unitIds } },
    data: { deletedAt: new Date() },
  });
  for (const unitId of new Set(unitIds)) {
    await tx.userUnit.upsert({
      where: { userId_unitId: { userId, unitId } },
      update: { deletedAt: null },
      create: { userId, unitId },
    });
  }
}

export async function listUsers(prisma: PrismaClient): Promise<UserDto[]> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null },
    include,
    orderBy: { username: 'asc' },
  });
  const locked = await lockedUsernames(prisma);
  return users.map((user) => toDto(user, locked));
}

export async function createUser(
  prisma: PrismaClient,
  actor: Actor,
  input: CreateUserInput,
): Promise<UserDto> {
  const { password, roleCode, managedUnitIds, ...data } = input;
  await assertUnique(prisma, data.email, data.username);
  await assertUnitsExist(prisma, [data.unitId, ...managedUnitIds]);
  const passwordHash = await argon2.hash(password);
  return prisma.$transaction(async (tx) => {
    const role = await tx.role.findUniqueOrThrow({ where: { code: roleCode } });
    const user = await tx.user.create({ data: { ...data, passwordHash, roleId: role.id } });
    await setManagedUnits(tx, user.id, managedUnitIds);
    await audit(tx, {
      userId: actor.userId,
      action: 'create',
      resource: 'user',
      resourceId: user.id,
      detail: { username: user.username, roleCode, managedUnitIds },
      ip: actor.ip,
    });
    const row = await tx.user.findUniqueOrThrow({ where: { id: user.id }, include });
    return toDto(row, await lockedUsernames(tx));
  });
}

export async function updateUser(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  input: UpdateUserInput,
): Promise<UserDto> {
  const { roleCode, managedUnitIds, ...data } = input;
  await assertUnique(prisma, data.email, undefined, id);
  await assertUnitsExist(prisma, [data.unitId, ...managedUnitIds]);

  const result = await prisma.$transaction(
    async (tx) => {
      const current = await tx.user.findFirst({ where: { id, deletedAt: null }, include });
      if (!current) throw notFound();

      const losesAdmin =
        current.role.code === 'ADMIN' && current.active && (roleCode !== 'ADMIN' || !data.active);
      if (losesAdmin) {
        const others = await tx.user.count({
          where: { id: { not: id }, active: true, deletedAt: null, role: { code: 'ADMIN' } },
        });
        if (others === 0) {
          throw new AppError(
            409,
            'LAST_ADMIN',
            'Không thể khóa hoặc đổi vai trò của quản trị viên cuối cùng.',
          );
        }
      }

      const role = await tx.role.findUniqueOrThrow({ where: { code: roleCode } });
      await tx.user.update({ where: { id }, data: { ...data, roleId: role.id } });
      await setManagedUnits(tx, id, managedUnitIds);
      // Đổi vai trò thì bỏ phần chỉnh quyền riêng của vai trò cũ.
      if (current.roleId !== role.id) {
        await tx.userPermission.updateMany({
          where: { userId: id, deletedAt: null },
          data: { deletedAt: new Date() },
        });
      }
      await audit(tx, {
        userId: actor.userId,
        action: 'update',
        resource: 'user',
        resourceId: id,
        detail: {
          from: { roleCode: current.role.code, active: current.active },
          to: { roleCode, active: data.active, managedUnitIds },
        },
        ip: actor.ip,
      });
      const row = await tx.user.findUniqueOrThrow({ where: { id }, include });
      return toDto(row, await lockedUsernames(tx));
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  if (!input.active) await revokeSessions(prisma, id);
  return result;
}

export async function resetPassword(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  password: string,
): Promise<void> {
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) throw notFound();
  await prisma.user.update({
    where: { id },
    data: {
      passwordHash: await argon2.hash(password),
      mustChangePassword: true,
    },
  });
  await clearAttempts(prisma, user.username);
  await revokeSessions(prisma, id);
  await audit(prisma, {
    userId: actor.userId,
    action: 'reset_password',
    resource: 'user',
    resourceId: id,
    ip: actor.ip,
  });
}

export async function getUserPermissions(
  prisma: PrismaClient,
  id: number,
): Promise<UserPermissionDto[]> {
  const user = await prisma.user.findFirst({
    where: { id, deletedAt: null },
    include: {
      role: {
        include: {
          permissions: { where: { allow: true, deletedAt: null }, include: { permission: true } },
        },
      },
      permissions: { where: { deletedAt: null }, include: { permission: true } },
    },
  });
  if (!user) throw notFound();
  const roleCode = user.role.code as RoleCode;
  const defaults = user.role.permissions.map(
    (rp) => `${rp.permission.resource}:${rp.permission.action}`,
  );
  const overrides = user.permissions.map((up) => ({
    code: `${up.permission.resource}:${up.permission.action}`,
    allow: up.allow,
  }));
  const effective = resolvePermissions(roleCode, defaults, overrides);
  return PERMISSIONS.map((p) => {
    const code = `${p.resource}:${p.action}`;
    return {
      code,
      name: p.name,
      roleDefault: roleCode === 'ADMIN' || defaults.includes(code),
      override: overrides.find((o) => o.code === code)?.allow ?? null,
      effective: effective.has(code),
      adminOnly: !!p.adminOnly,
    };
  });
}

export async function setUserPermissions(
  prisma: PrismaClient,
  actor: Actor,
  id: number,
  changes: { code: string; allow: boolean | null }[],
): Promise<UserPermissionDto[]> {
  const user = await prisma.user.findFirst({
    where: { id, deletedAt: null },
    include: { role: true },
  });
  if (!user) throw notFound();
  if (user.role.code === 'ADMIN') {
    throw new AppError(400, 'ADMIN_PERMISSIONS', 'Quản trị viên luôn có toàn bộ quyền.');
  }
  await prisma.$transaction(async (tx) => {
    for (const { code, allow } of changes) {
      const definition = PERMISSIONS.find((p) => `${p.resource}:${p.action}` === code);
      if (!definition)
        throw new AppError(400, 'UNKNOWN_PERMISSION', `Quyền không tồn tại: ${code}`);
      if (definition.adminOnly && allow) {
        throw new AppError(400, 'ADMIN_ONLY', `Quyền "${definition.name}" chỉ dành cho quản trị.`);
      }
      const permission = await tx.permission.findUniqueOrThrow({
        where: {
          resource_action: { resource: definition.resource, action: definition.action },
        },
      });
      const key = { userId: id, permissionId: permission.id };
      if (allow === null) {
        await tx.userPermission.updateMany({ where: key, data: { deletedAt: new Date() } });
      } else {
        await tx.userPermission.upsert({
          where: { userId_permissionId: key },
          update: { allow, deletedAt: null },
          create: { ...key, allow },
        });
      }
    }
    await audit(tx, {
      userId: actor.userId,
      action: 'update_permissions',
      resource: 'user',
      resourceId: id,
      detail: { changes },
      ip: actor.ip,
    });
  });
  return getUserPermissions(prisma, id);
}
