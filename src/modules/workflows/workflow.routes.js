import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, authorizeRoles('ADMIN'));

router.get('/', asyncHandler(async (req, res) => {
  const workflows = await prisma.approvalWorkflow.findMany({
    where: { organizationId: req.user.organizationId },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, workflows);
}));

router.post('/', asyncHandler(async (req, res) => {
  const { name, module, isActive, status, steps } = req.body;
  const wf = await prisma.approvalWorkflow.create({
    data: {
      name: name || 'Workflow',
      module: module || 'LeaveRequest',
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      status: status || 'ACTIVE',
      steps: steps ?? [],
      organizationId: req.user.organizationId,
    },
  });
  return created(res, wf);
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const { name, module, isActive, status, steps } = req.body;
  const wf = await prisma.approvalWorkflow.update({
    where: { id: req.params.id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(module !== undefined ? { module } : {}),
      ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(steps !== undefined ? { steps } : {}),
      version: { increment: 1 },
    },
  });
  return ok(res, wf);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await prisma.approvalWorkflow.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
}));

export default router;
