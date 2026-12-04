import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import publicRoutes from '../modules/public/public.routes.js';
import adminRoutes from '../modules/admin/admin.routes.js';
import hrRoutes from '../modules/hr/hr.routes.js';
import managerRoutes from '../modules/manager/manager.routes.js';
import employeeRoutes from '../modules/employee/employee.routes.js';
import notificationRoutes from '../modules/notifications/notification.routes.js';
import settingsRoutes from '../modules/settings/settings.routes.js';
import workflowRoutes from '../modules/workflows/workflow.routes.js';
import uploadRoutes from '../modules/upload/upload.routes.js';
import backupRoutes from '../modules/backups/backup.routes.js';
import importRoutes from '../modules/import/import.routes.js';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({ success: true, message: 'GW Manpower API is running' });
});

router.use('/auth', authRoutes);
router.use('/public', publicRoutes);
router.use('/admin', adminRoutes);
router.use('/hr', hrRoutes);
router.use('/manager', managerRoutes);
router.use('/employee', employeeRoutes);
router.use('/notifications', notificationRoutes);
router.use('/settings', settingsRoutes);
router.use('/workflows', workflowRoutes);
router.use('/upload', uploadRoutes);
router.use('/backups', backupRoutes);
router.use('/import', importRoutes);

export default router;
