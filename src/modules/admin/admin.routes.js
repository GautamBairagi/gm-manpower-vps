import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles, authorizeRolesOrPerm } from '../../middlewares/role.middleware.js';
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
  clearAuditLogs,
  deleteAuditLog,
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
  impersonateUser,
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
  createManualAttendance,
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
const userReadAccess = authorizeRolesOrPerm(['ADMIN', 'HR', 'MANAGER'], 'employeeManagement');
const orgSettingsAccess = authorizeRolesOrPerm(['ADMIN'], 'adminSettings');
const employeeMgmtAccess = authorizeRolesOrPerm(['ADMIN', 'HR'], 'employeeManagement');
const attendanceMgmtAccess = authorizeRolesOrPerm(['ADMIN', 'HR', 'MANAGER'], 'attendanceManagement');
const reportsAccess = authorizeRolesOrPerm(['ADMIN', 'HR'], 'reportingAccess');

router.get('/stats', adminOnly, getDashboardStats);
router.get('/organization', getOrganization);
router.patch('/organization', orgSettingsAccess, updateOrganization);
router.post('/organization/logo', orgSettingsAccess, upload.single('file'), uploadOrganizationLogo);
router.delete('/organization/logo', orgSettingsAccess, deleteOrganizationLogo);

router.get('/departments', getDepartments);
router.post('/departments', orgSettingsAccess, validateBody(departmentSchema), createDepartment);
router.patch('/departments/:id', orgSettingsAccess, updateDepartment);
router.delete('/departments/:id', orgSettingsAccess, deleteDepartment);

router.get('/locations', getLocations);
router.post('/locations', adminOnly, validateBody(locationSchema), createLocation);
router.patch('/locations/:id', adminOnly, updateLocation);
router.delete('/locations/:id', adminOnly, deleteLocation);

router.get('/users', userReadAccess, getAllUsers);
router.get('/users/:id', userReadAccess, getUserById);
router.post('/users', employeeMgmtAccess, createUser);
router.patch('/users/:id', authorizeRolesOrPerm(['ADMIN'], 'employeeManagement'), updateUser);
router.post('/users/:id/toggle-active', employeeMgmtAccess, toggleUserActive);
router.post('/users/:id/impersonate', adminOnly, impersonateUser);
router.delete('/users/:id', authorizeRolesOrPerm(['ADMIN'], 'employeeManagement'), deleteUser);

router.get('/shifts', staffRead, getShifts);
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

router.get('/attendance', staffRead, getAllAttendance);
router.post('/attendance', attendanceMgmtAccess, createManualAttendance);
router.patch('/attendance/:id', attendanceMgmtAccess, updateAttendance);
router.delete('/attendance/:id', attendanceMgmtAccess, deleteAttendance);
router.get('/audit-logs', adminOnly, getAuditLogs);
router.delete('/audit-logs', adminOnly, clearAuditLogs);
router.delete('/audit-logs/:id', adminOnly, deleteAuditLog);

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

router.get('/reports/data', staffRead, getReportSummary);

export default router;
