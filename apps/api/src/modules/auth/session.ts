import { createHash, randomBytes } from 'node:crypto';
import type { RoleCode } from '@qlns/shared';
import type { CookieOptions, Request } from 'express';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { AppContext, Actor } from '../../lib/context.js';
import { loadUnitScope, resolvePermissions } from './access.js';

export const SESSION_COOKIE = 'qlns_sid';
export const IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;

/** CSDL chỉ lưu giá trị băm, lộ bảng sessions không dùng lại được phiên. */
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const expiry = () => new Date(Date.now() + IDLE_TIMEOUT_MS);

export function cookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: 'strict', secure, path: '/' };
}

function readToken(req: Request): string | null {
  const match = req.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return match ? match.slice(SESSION_COOKIE.length + 1) : null;
}

export async function createSession(
  { prisma }: AppContext,
  userId: number,
  req: Request,
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.session.create({
    data: {
      id: hash(token),
      userId,
      expiresAt: expiry(),
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 512),
    },
  });
  return token;
}

export async function revokeSessions(
  prisma: AppContext['prisma'],
  userId: number,
  exceptId?: string,
): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null, ...(exceptId && { id: { not: exceptId } }) },
    data: { revokedAt: new Date() },
  });
}

const userInclude = {
  role: {
    include: {
      permissions: {
        where: { allow: true, deletedAt: null },
        include: { permission: true },
      },
    },
  },
  permissions: { where: { deletedAt: null }, include: { permission: true } },
  managedUnits: { where: { deletedAt: null } },
} satisfies Prisma.UserInclude;

async function toActor(
  prisma: PrismaClient,
  user: Prisma.UserGetPayload<{ include: typeof userInclude }>,
  sessionId: string,
  ip: string | undefined,
): Promise<Actor> {
  const roleCode = user.role.code as RoleCode;
  const code = (p: { resource: string; action: string }) => `${p.resource}:${p.action}`;
  return {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    roleCode,
    mustChangePassword: user.mustChangePassword,
    permissions: resolvePermissions(
      roleCode,
      user.role.permissions.map((rp) => code(rp.permission)),
      user.permissions.map((up) => ({ code: code(up.permission), allow: up.allow })),
    ),
    unitScope: await loadUnitScope(
      prisma,
      roleCode,
      user.managedUnits.map((u) => u.unitId),
    ),
    sessionId,
    ip,
  };
}

/** Quyền hiện tại của một người dùng khi không có phiên (callback của trình soạn thảo). */
export async function loadUserActor(
  prisma: PrismaClient,
  userId: number,
  ip: string | undefined,
): Promise<Actor | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userInclude });
  if (!user || !user.active || user.deletedAt) return null;
  return toActor(prisma, user, '', ip);
}

export async function loadActor({ prisma }: AppContext, req: Request): Promise<Actor | null> {
  const token = readToken(req);
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { id: hash(token) },
    include: { user: { include: userInclude } },
  });
  const now = new Date();
  if (!session || session.revokedAt || session.expiresAt <= now) return null;
  const { user } = session;
  if (!user.active || user.deletedAt) return null;

  // Gia hạn theo hoạt động, tối đa mỗi phút ghi một lần.
  if (now.getTime() - session.lastSeenAt.getTime() > 60_000) {
    await prisma.session.update({
      where: { id: session.id },
      data: { lastSeenAt: now, expiresAt: expiry() },
    });
  }

  return toActor(prisma, user, session.id, req.ip);
}
