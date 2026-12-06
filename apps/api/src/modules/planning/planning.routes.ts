import {
  planningSchema,
  planningTermSchema,
  planningUpdateSchema,
  type PlanningTermDto,
} from '@qlns/shared';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { findEditable, findViewable } from '../persons/persons.service.js';
import {
  createPlanning,
  deletePlanning,
  listPlannings,
  updatePlanning,
} from './planning.service.js';

const select = { id: true, name: true, fromYear: true, toYear: true, active: true } as const;

export function planningTermRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('planning_term:manage');

  router.get('/', async (_req, res) => {
    const rows = await prisma.planningTerm.findMany({
      where: { deletedAt: null },
      select,
      orderBy: [{ fromYear: 'desc' }, { id: 'desc' }],
    });
    res.json(rows satisfies PlanningTermDto[]);
  });

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = planningTermSchema.parse(req.body);
    const row = await prisma.planningTerm.create({ data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'planning_term',
      resourceId: row.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(row);
  });

  // Không có xoá: nhiệm kỳ không dùng nữa thì ngừng sử dụng.
  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = planningTermSchema.parse(req.body);
    if (!(await prisma.planningTerm.findFirst({ where: { id, deletedAt: null } }))) {
      throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy nhiệm kỳ quy hoạch.');
    }
    const row = await prisma.planningTerm.update({ where: { id }, data, select });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'planning_term',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(row);
  });

  return router;
}

/** Quy hoạch là dữ liệu nhạy cảm: chỉ người có quyền xem quy hoạch; ghi nhật ký cả thao tác xem. */
export function planningRoutes({ prisma }: AppContext): Router {
  const router = Router();

  router.get('/', requirePermission('planning:view'), async (req, res) => {
    const actor = actorOf(req);
    const personId = idParam(req.query.personId);
    await findViewable(prisma, actor, personId);
    await audit(prisma, {
      userId: actor.userId,
      action: 'view',
      resource: 'planning',
      resourceId: personId,
      ip: actor.ip,
    });
    res.json(await listPlannings(prisma, personId));
  });

  const write = requirePermission('planning:write');

  router.post('/', write, async (req, res) => {
    const actor = actorOf(req);
    const { personId, ...rest } = planningSchema
      .extend({ personId: z.number().int().positive() })
      .parse(req.body);
    await findEditable(prisma, actor, personId);
    const id = await prisma.$transaction((tx) => createPlanning(tx, actor, personId, rest));
    res.status(201).json({ id });
  });

  router.put('/:id', write, async (req, res) => {
    const input = planningUpdateSchema.parse(req.body);
    await prisma.$transaction((tx) =>
      updatePlanning(tx, actorOf(req), idParam(req.params.id), input),
    );
    res.status(204).end();
  });

  router.delete('/:id', write, async (req, res) => {
    await prisma.$transaction((tx) => deletePlanning(tx, actorOf(req), idParam(req.params.id)));
    res.status(204).end();
  });

  return router;
}
