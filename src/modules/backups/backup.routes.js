import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, authorizeRoles('ADMIN'));

router.get('/', asyncHandler(async (req, res) => {
  const backups = await prisma.backupRecord.findMany({
    where: { organizationId: req.user.organizationId },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, backups);
}));

router.post('/', asyncHandler(async (req, res) => {
  const backup = await prisma.backupRecord.create({
    data: {
      organizationId: req.user.organizationId,
      type: req.body.type || 'DATA_AND_DOCUMENTS',
      status: 'COMPLETED',
      includedModules: req.body.includedModules || ['organization', 'users', 'attendance', 'leaves'],
    },
  });
  return created(res, backup);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await prisma.backupRecord.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
}));

export default router;
