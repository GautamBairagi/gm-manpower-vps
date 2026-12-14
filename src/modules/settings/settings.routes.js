import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({
    where: { id: req.user.organizationId },
    select: { settings: true },
  });
  return ok(res, org?.settings || {});
}));

router.put('/', authorizeRoles('ADMIN'), asyncHandler(async (req, res) => {
  const existing = await prisma.organization.findUnique({
    where: { id: req.user.organizationId },
    select: { settings: true },
  });
  const merged = { ...(existing?.settings || {}), ...(req.body || {}) };
  await prisma.organization.update({
    where: { id: req.user.organizationId },
    data: { settings: merged },
  });
  return ok(res, merged);
}));

router.get('/master-currency', asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({
    where: { id: req.user.organizationId },
    select: { settings: true },
  });
  const currency = org?.settings?.masterCurrency || 'USD ($) - US Dollar';
  return ok(res, { currency });
}));

export default router;
