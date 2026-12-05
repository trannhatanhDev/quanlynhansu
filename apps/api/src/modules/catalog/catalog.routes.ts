import { positionSchema, unitSchema, type UnitDto } from '@qlns/shared';
import { Router } from 'express';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/app-error.js';
import { audit } from '../../lib/audit.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { requirePermission } from '../../middleware/auth.js';
import { expandUnits } from '../auth/access.js';

const unitSelect = { id: true, name: true, shortName: true, parentId: true } as const;
const positionSelect = { id: true, code: true, name: true, active: true } as const;
const notFound = () => new AppError(404, 'NOT_FOUND', 'Không tìm thấy dữ liệu.');

async function listUnits(prisma: PrismaClient): Promise<UnitDto[]> {
  return prisma.unit.findMany({
    where: { deletedAt: null },
    select: unitSelect,
    orderBy: { name: 'asc' },
  });
}

async function assertUnitValid(
  prisma: PrismaClient,
  input: { shortName: string; parentId: number | null },
  id?: number,
) {
  const units = await listUnits(prisma);
  if (id && !units.some((u) => u.id === id)) throw notFound();
  // Tên viết tắt dùng để đối chiếu khi nhập Excel nên không được trùng.
  const short = input.shortName.toLocaleLowerCase('vi');
  if (units.some((u) => u.id !== id && u.shortName.toLocaleLowerCase('vi') === short)) {
    throw new AppError(409, 'DUPLICATE', 'Tên viết tắt đã được dùng cho đơn vị khác.');
  }
  if (input.parentId === null) return;
  if (!units.some((u) => u.id === input.parentId)) {
    throw new AppError(400, 'UNKNOWN_UNIT', 'Đơn vị cấp trên không tồn tại.');
  }
  if (id && expandUnits([id], units).has(input.parentId)) {
    throw new AppError(400, 'UNIT_CYCLE', 'Không thể chọn chính đơn vị này hoặc đơn vị con.');
  }
}

export function unitRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('catalog:manage');

  router.get('/', async (_req, res) => {
    res.json(await listUnits(prisma));
  });

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = unitSchema.parse(req.body);
    await assertUnitValid(prisma, data);
    const unit = await prisma.unit.create({ data, select: unitSelect });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'unit',
      resourceId: unit.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(unit);
  });

  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = unitSchema.parse(req.body);
    await assertUnitValid(prisma, data, id);
    const unit = await prisma.unit.update({ where: { id }, data, select: unitSelect });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'unit',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(unit);
  });

  router.delete('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const unit = await prisma.unit.findFirst({
      where: { id, deletedAt: null },
      include: {
        _count: {
          select: {
            children: { where: { deletedAt: null } },
            persons: true,
            appointments: true,
            users: true,
            managers: { where: { deletedAt: null } },
            positionHistory: true,
            plannings: true,
          },
        },
      },
    });
    if (!unit) throw notFound();
    if (Object.values(unit._count).some((count) => count > 0)) {
      throw new AppError(409, 'IN_USE', 'Đơn vị đang được sử dụng nên không xoá được.');
    }
    await prisma.unit.update({ where: { id }, data: { deletedAt: new Date() } });
    await audit(prisma, {
      userId: actor.userId,
      action: 'delete',
      resource: 'unit',
      resourceId: id,
      ip: actor.ip,
    });
    res.status(204).end();
  });

  return router;
}

export function positionRoutes({ prisma }: AppContext): Router {
  const router = Router();
  const manage = requirePermission('catalog:manage');

  const assertCodeFree = async (code: string, id?: number) => {
    const clash = await prisma.position.findFirst({
      where: { code, ...(id && { id: { not: id } }) },
    });
    if (clash) throw new AppError(409, 'DUPLICATE', 'Mã chức vụ đã tồn tại.');
  };

  router.get('/', async (_req, res) => {
    res.json(
      await prisma.position.findMany({
        where: { deletedAt: null },
        select: positionSelect,
        orderBy: { name: 'asc' },
      }),
    );
  });

  router.post('/', manage, async (req, res) => {
    const actor = actorOf(req);
    const data = positionSchema.parse(req.body);
    await assertCodeFree(data.code);
    const position = await prisma.position.create({ data, select: positionSelect });
    await audit(prisma, {
      userId: actor.userId,
      action: 'create',
      resource: 'position',
      resourceId: position.id,
      detail: data,
      ip: actor.ip,
    });
    res.status(201).json(position);
  });

  // Không có xoá: chức vụ không dùng nữa thì chuyển active = false.
  router.put('/:id', manage, async (req, res) => {
    const actor = actorOf(req);
    const id = idParam(req.params.id);
    const data = positionSchema.parse(req.body);
    if (!(await prisma.position.findFirst({ where: { id, deletedAt: null } }))) throw notFound();
    await assertCodeFree(data.code, id);
    const position = await prisma.position.update({
      where: { id },
      data,
      select: positionSelect,
    });
    await audit(prisma, {
      userId: actor.userId,
      action: 'update',
      resource: 'position',
      resourceId: id,
      detail: data,
      ip: actor.ip,
    });
    res.json(position);
  });

  return router;
}
