import { Router } from 'express';
import { AppError } from '../../lib/app-error.js';
import { actorOf, idParam, type AppContext } from '../../lib/context.js';
import { visibleNotifications } from './notifications.service.js';

/** Thông báo của chính người đăng nhập; không xem được thông báo của người khác. */
export function notificationRoutes({ prisma }: AppContext): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const where = visibleNotifications(actorOf(req));
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { id: 'desc' }, take: 50 }),
      prisma.notification.count({ where: { AND: [where, { readAt: null }] } }),
    ]);
    res.json({
      unread,
      items: items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        content: n.content,
        link: n.link,
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  });

  router.post('/read-all', async (req, res) => {
    await prisma.notification.updateMany({
      where: { userId: actorOf(req).userId, readAt: null },
      data: { readAt: new Date() },
    });
    res.status(204).end();
  });

  router.post('/:id/read', async (req, res) => {
    const result = await prisma.notification.updateMany({
      where: { id: idParam(req.params.id), userId: actorOf(req).userId },
      data: { readAt: new Date() },
    });
    if (result.count === 0) throw new AppError(404, 'NOT_FOUND', 'Không tìm thấy thông báo.');
    res.status(204).end();
  });

  return router;
}
