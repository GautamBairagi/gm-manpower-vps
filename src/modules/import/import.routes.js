import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { asyncHandler, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, authorizeRoles('ADMIN', 'HR'));

router.get('/template/:entity', (req, res) => {
  const entity = req.params.entity || 'employees';
  const csv =
    entity === 'employees'
      ? 'Full Name,Email,Role,Department,Base Salary\nJohn Wick,john.wick@hcm.ai,Manager,Management,65000\nSarah Connor,sarah.connor@hcm.ai,Staff,Human Resources,55000'
      : 'Employee ID,Record Type,Amount,Effective Date\nEMP-001,Regular,50000,2026-10-01';

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${entity}_template.csv"`);
  res.send(csv);
});

router.post('/preview/:entity', asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  return ok(res, {
    totalRows: rows.length,
    validRows: rows.length,
    invalidRows: 0,
    rows,
    errors: [],
  });
}));

router.post('/execute/:entity', asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  return ok(res, { count: rows.length, message: `${rows.length} records queued for import.` });
}));

export default router;
