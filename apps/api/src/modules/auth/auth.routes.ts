import { changePasswordSchema, loginSchema, type CurrentUser } from '@qlns/shared';
import argon2 from 'argon2';
import { Router } from 'express';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, type Actor, type AppContext } from '../../lib/context.js';
import { defaultTermYears } from '../../lib/settings.js';
import { passwordProvider } from './password-provider.js';
import { SESSION_COOKIE, cookieOptions, createSession, revokeSessions } from './session.js';

const toCurrentUser = (actor: Actor): Omit<CurrentUser, 'defaultTermYears'> => ({
  id: actor.userId,
  username: actor.username,
  fullName: actor.fullName,
  roleCode: actor.roleCode,
  permissions: [...actor.permissions],
  mustChangePassword: actor.mustChangePassword,
});

export function authRoutes(context: AppContext): Router {
  const { prisma, cookieSecure } = context;
  const provider = passwordProvider(prisma);
  const router = Router();

  router.post('/login', async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    let userId: number;
    try {
      ({ userId } = await provider.authenticate(username, password, req.ip ?? ''));
    } catch (error) {
      await audit(prisma, {
        userId: null,
        action: 'login_failed',
        resource: 'auth',
        detail: { username },
        ip: req.ip,
      });
      throw error;
    }
    const token = await createSession(context, userId, req);
    await audit(prisma, { userId, action: 'login', resource: 'auth', ip: req.ip });
    res.cookie(SESSION_COOKIE, token, cookieOptions(cookieSecure));
    res.status(204).end();
  });

  router.get('/me', async (req, res) => {
    const user: CurrentUser = {
      ...toCurrentUser(actorOf(req)),
      defaultTermYears: await defaultTermYears(prisma),
    };
    res.json(user);
  });

  router.post('/logout', async (req, res) => {
    if (req.actor) {
      await audit(prisma, {
        userId: req.actor.userId,
        action: 'logout',
        resource: 'auth',
        ip: req.ip,
      });
      await prisma.session.update({
        where: { id: req.actor.sessionId },
        data: { revokedAt: new Date() },
      });
    }
    res.clearCookie(SESSION_COOKIE, cookieOptions(cookieSecure));
    res.status(204).end();
  });

  router.post('/change-password', async (req, res) => {
    const actor = actorOf(req);
    const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new AppError(400, 'WRONG_PASSWORD', 'Mật khẩu hiện tại không đúng.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await argon2.hash(newPassword), mustChangePassword: false },
    });
    // Đăng xuất các phiên khác.
    await revokeSessions(prisma, user.id, actor.sessionId);
    await audit(prisma, {
      userId: user.id,
      action: 'change_password',
      resource: 'auth',
      ip: req.ip,
    });
    res.status(204).end();
  });

  return router;
}
