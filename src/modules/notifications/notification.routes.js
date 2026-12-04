import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const notifications = await prisma.notification.findMany({
    where: { OR: [{ userId: req.user.id }, { userId: null }] },
    orderBy: { createdAt: 'desc' },
  });
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  return ok(res, notifications, { unreadCount });
}));

router.patch('/:id/read', asyncHandler(async (req, res) => {
  await prisma.notification.update({ where: { id: req.params.id }, data: { isRead: true } });
  return ok(res, { read: true });
}));

router.post('/read-all', asyncHandler(async (req, res) => {
  await prisma.notification.updateMany({
    where: { OR: [{ userId: req.user.id }, { userId: null }] },
    data: { isRead: true },
  });
  return ok(res, { readAll: true });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await prisma.notification.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
}));

export default router;
