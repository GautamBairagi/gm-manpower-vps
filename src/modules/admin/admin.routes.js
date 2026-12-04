import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import { validateBody } from '../../middlewares/validate.middleware.js';
import { departmentSchema, locationSchema } from '../../validators/core.validator.js';
import {
  createDepartment,
  createHoliday,
  createLocation,
  createOvertimePolicy,
  createPolicy,
  createRole,
  createShift,
  createUser,
  deleteDepartment,
  deleteHoliday,
  deleteLocation,
  deleteOrganizationLogo,
  deleteOvertimePolicy,
  deletePolicy,
  deleteRole,
  deleteShift,
  deleteUser,
  duplicateRole,
  getAllAttendance,
  getAllUsers,
  getAuditLogs,
  getDashboardStats,
  getDepartments,
  getHolidays,
  getLocations,
  getOrganization,
  getOvertimePolicies,
  getPolicies,
  getRoles,
  getShifts,
  getUserById,
  toggleUserActive,
  updateDepartment,
  updateHoliday,
  updateLocation,
  updateOrganization,
  updateOvertimePolicy,
  updatePolicy,
  updateRole,
  updateShift,
  updateUser,
  uploadOrganizationLogo,
} from './admin.controller.js';
import {
  createAnnouncement,
  createBenefit,
  createCalendar,
  createIntegration,
  deleteAttendance,
  deleteBenefit,
  deleteCalendar,
  deleteIntegration,
  getAnnouncements,
  getBenefits,
  getCalendars,
  getIntegrations,
  getReportSummary,
  updateAttendance,
  updateBenefit,
  updateCalendar,
  updateIntegration,
} from '../../controllers/admin.extended.controller.js';

const router = Router();

router.use(authenticate);

const adminOnly = authorizeRoles('ADMIN');
const hrAndAdmin = authorizeRoles('ADMIN', 'HR');
const staffRead = authorizeRoles('ADMIN', 'HR', 'MANAGER');

router.get('/stats', adminOnly, getDashboardStats);
router.get('/organization', getOrganization);
router.patch('/organization', adminOnly, updateOrganization);
router.post('/organization/logo', adminOnly, upload.single('file'), uploadOrganizationLogo);
router.delete('/organization/logo', adminOnly, deleteOrganizationLogo);

router.get('/departments', getDepartments);
router.post('/departments', adminOnly, validateBody(departmentSchema), createDepartment);
router.patch('/departments/:id', adminOnly, updateDepartment);
router.delete('/departments/:id', adminOnly, deleteDepartment);

router.get('/locations', getLocations);
router.post('/locations', adminOnly, validateBody(locationSchema), createLocation);
router.patch('/locations/:id', adminOnly, updateLocation);
router.delete('/locations/:id', adminOnly, deleteLocation);

router.get('/users', staffRead, getAllUsers);
router.get('/users/:id', staffRead, getUserById);
router.post('/users', hrAndAdmin, createUser);
router.patch('/users/:id', adminOnly, updateUser);
router.post('/users/:id/toggle-active', hrAndAdmin, toggleUserActive);
router.delete('/users/:id', adminOnly, deleteUser);

router.get('/shifts', adminOnly, getShifts);
router.post('/shifts', adminOnly, createShift);
router.patch('/shifts/:id', adminOnly, updateShift);
router.delete('/shifts/:id', adminOnly, deleteShift);

router.get('/overtime-policies', adminOnly, getOvertimePolicies);
router.post('/overtime-policies', adminOnly, createOvertimePolicy);
router.patch('/overtime-policies/:id', adminOnly, updateOvertimePolicy);
router.delete('/overtime-policies/:id', adminOnly, deleteOvertimePolicy);

router.get('/holidays', getHolidays);
router.post('/holidays', adminOnly, createHoliday);
router.patch('/holidays/:id', adminOnly, updateHoliday);
router.delete('/holidays/:id', adminOnly, deleteHoliday);

router.get('/policies', getPolicies);
router.post('/policies', adminOnly, createPolicy);
router.patch('/policies/:id', adminOnly, updatePolicy);
router.delete('/policies/:id', adminOnly, deletePolicy);

router.get('/roles', adminOnly, getRoles);
router.post('/roles', adminOnly, createRole);
router.post('/roles/:id/duplicate', adminOnly, duplicateRole);
router.patch('/roles/:id', adminOnly, updateRole);
router.delete('/roles/:id', adminOnly, deleteRole);

router.get('/attendance', adminOnly, getAllAttendance);
router.patch('/attendance/:id', adminOnly, updateAttendance);
router.delete('/attendance/:id', adminOnly, deleteAttendance);
router.get('/audit-logs', adminOnly, getAuditLogs);

router.get('/calendars', adminOnly, getCalendars);
router.post('/calendars', adminOnly, createCalendar);
router.patch('/calendars/:id', adminOnly, updateCalendar);
router.delete('/calendars/:id', adminOnly, deleteCalendar);

router.get('/benefits', adminOnly, getBenefits);
router.post('/benefits', adminOnly, createBenefit);
router.patch('/benefits/:id', adminOnly, updateBenefit);
router.delete('/benefits/:id', adminOnly, deleteBenefit);

router.get('/announcements', getAnnouncements);
router.post('/announcements', adminOnly, createAnnouncement);

router.get('/integrations', adminOnly, getIntegrations);
router.post('/integrations', adminOnly, createIntegration);
router.patch('/integrations/:id', adminOnly, updateIntegration);
router.delete('/integrations/:id', adminOnly, deleteIntegration);

router.get('/reports/data', hrAndAdmin, getReportSummary);

export default router;
