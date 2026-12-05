import {
  createUserSchema,
  resetPasswordSchema,
  updateUserSchema,
  userPermissionsSchema,
} from '@qlns/shared';
import { Router } from 'express';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import * as service from './users.service.js';

export function userRoutes({ prisma }: AppContext): Router {
  const router = Router();
  router.use(requirePermission('account:manage'));

  router.get('/', async (_req, res) => {
    res.json(await service.listUsers(prisma));
  });
  router.post('/', async (req, res) => {
    const input = createUserSchema.parse(req.body);
    res.status(201).json(await service.createUser(prisma, actorOf(req), input));
  });
  router.put('/:id', async (req, res) => {
    const input = updateUserSchema.parse(req.body);
    res.json(await service.updateUser(prisma, actorOf(req), idParam(req.params.id), input));
  });
  router.post('/:id/reset-password', async (req, res) => {
    const { password } = resetPasswordSchema.parse(req.body);
    await service.resetPassword(prisma, actorOf(req), idParam(req.params.id), password);
    res.status(204).end();
  });
  router.get('/:id/permissions', async (req, res) => {
    res.json(await service.getUserPermissions(prisma, idParam(req.params.id)));
  });
  router.put('/:id/permissions', async (req, res) => {
    const { overrides } = userPermissionsSchema.parse(req.body);
    res.json(
      await service.setUserPermissions(prisma, actorOf(req), idParam(req.params.id), overrides),
    );
  });
  return router;
}
