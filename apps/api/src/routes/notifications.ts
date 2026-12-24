import { Router } from 'express';
import { prisma } from '../lib/prisma';
import { authenticate } from '../middleware/auth';
import { notFound } from '../lib/errors';

const router = Router();
router.use(authenticate);

router.get('/', async (req, res) => {
  const unreadOnly = req.query.unread === 'true';
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: req.user!.id, channel: 'IN_APP', ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.notification.count({ where: { userId: req.user!.id, channel: 'IN_APP', readAt: null } }),
  ]);
  res.json({ data: { items, unreadCount } });
});

router.post('/:id/read', async (req, res) => {
  const notification = await prisma.notification.findUnique({ where: { id: String(req.params.id) } });
  if (!notification || notification.userId !== req.user!.id) throw notFound('Notification not found');
  const updated = await prisma.notification.update({ where: { id: notification.id }, data: { readAt: notification.readAt ?? new Date() } });
  res.json({ data: updated });
});

router.post('/read-all', async (req, res) => {
  const result = await prisma.notification.updateMany({ where: { userId: req.user!.id, channel: 'IN_APP', readAt: null }, data: { readAt: new Date() } });
  res.json({ data: { updated: result.count } });
});

export default router;
