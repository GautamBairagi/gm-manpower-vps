import crypto from 'node:crypto';
import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate, authorizeRoles('ADMIN'));

const collectOrgBackupData = async (organizationId, modules = []) => {
  const modSet = new Set(Array.isArray(modules) && modules.length > 0 ? modules : ['organization', 'users', 'departments', 'locations', 'attendance', 'leaves', 'policies', 'audit']);
  const payload = {};
  const recordCounts = {};

  if (modSet.has('organization')) {
    const org = await prisma.organization.findUnique({ where: { id: organizationId } });
    payload.organization = org;
    recordCounts.organization = org ? 1 : 0;
  }
  if (modSet.has('users') || modSet.has('employee_profiles')) {
    const users = await prisma.user.findMany({
      where: { organizationId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        status: true,
        locationId: true,
        createdAt: true,
        employeeProfile: true,
      },
    });
    payload.users = users;
    recordCounts.users = users.length;
  }
  if (modSet.has('departments')) {
    const departments = await prisma.department.findMany({ where: { organizationId } });
    payload.departments = departments;
    recordCounts.departments = departments.length;
  }
  if (modSet.has('locations')) {
    const locations = await prisma.location.findMany({ where: { organizationId } });
    payload.locations = locations;
    recordCounts.locations = locations.length;
  }
  if (modSet.has('attendance')) {
    const attendance = await prisma.attendanceLog.findMany({ where: { user: { organizationId } } });
    payload.attendance = attendance;
    recordCounts.attendance = attendance.length;
  }
  if (modSet.has('leaves')) {
    const leaves = await prisma.leaveRequest.findMany({ where: { user: { organizationId } } });
    payload.leaves = leaves;
    recordCounts.leaves = leaves.length;
  }
  if (modSet.has('policies')) {
    const policies = await prisma.policy.findMany({ where: { organizationId } });
    payload.policies = policies;
    recordCounts.policies = policies.length;
  }
  if (modSet.has('audit')) {
    const auditLogs = await prisma.auditLog.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 500 });
    payload.auditLogs = auditLogs;
    recordCounts.audit = auditLogs.length;
  }

  return { payload, recordCounts };
};

router.get('/overview', asyncHandler(async (req, res) => {
  const organizationId = req.user.organizationId;
  const [org, backups] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true, plan: true } }),
    prisma.backupRecord.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' } }),
  ]);
  const latest = backups[0] || null;
  const totalBytes = backups.reduce((acc, b) => acc + (Number(b.fileSize) || 0), 0);

  return ok(res, {
    organization: org?.name || 'Organization',
    plan: org?.plan || 'Enterprise',
    lastBackupDate: latest?.createdAt || null,
    lastBackupStatus: latest?.status || 'NONE',
    lastBackupSize: latest?.fileSize || 0,
    totalStorageUsedMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    allocatedStorageMB: 5120,
    retentionDays: 30,
    totalBackups: backups.length,
  });
}));

router.get('/modules', asyncHandler(async (req, res) => {
  const organizationId = req.user.organizationId;
  const [usersCount, deptsCount, locsCount, attCount, leavesCount, policiesCount, auditCount] = await Promise.all([
    prisma.user.count({ where: { organizationId } }),
    prisma.department.count({ where: { organizationId } }),
    prisma.location.count({ where: { organizationId } }),
    prisma.attendanceLog.count({ where: { user: { organizationId } } }),
    prisma.leaveRequest.count({ where: { user: { organizationId } } }),
    prisma.policy.count({ where: { organizationId } }),
    prisma.auditLog.count({ where: { organizationId } }),
  ]);

  return ok(res, [
    { key: 'organization', label: 'Organization Settings', count: 1 },
    { key: 'users', label: 'Employees & Roles', count: usersCount },
    { key: 'departments', label: 'Departments', count: deptsCount },
    { key: 'locations', label: 'Geofence Locations', count: locsCount },
    { key: 'attendance', label: 'Attendance Logs', count: attCount },
    { key: 'leaves', label: 'Leave Requests', count: leavesCount },
    { key: 'policies', label: 'Compliance Policies', count: policiesCount },
    { key: 'audit', label: 'Audit Logs', count: auditCount },
  ]);
}));

router.get('/', asyncHandler(async (req, res) => {
  const backups = await prisma.backupRecord.findMany({
    where: { organizationId: req.user.organizationId },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, backups);
}));

router.get('/:id/status', asyncHandler(async (req, res) => {
  const backup = await prisma.backupRecord.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  if (!backup) return fail(res, 'Backup not found', 404);
  return ok(res, backup);
}));

router.get('/:id/download', asyncHandler(async (req, res) => {
  const backup = await prisma.backupRecord.findFirst({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  if (!backup) return fail(res, 'Backup not found', 404);

  const modules = Array.isArray(backup.includedModules) ? backup.includedModules : [];
  const { payload, recordCounts } = await collectOrgBackupData(req.user.organizationId, modules);
  return ok(res, {
    backupId: backup.id,
    exportedAt: new Date().toISOString(),
    type: backup.type,
    includedModules: modules,
    recordCounts,
    checksumSha256: backup.checksumSha256,
    data: payload,
  });
}));

router.post('/', asyncHandler(async (req, res) => {
  const modules = Array.isArray(req.body?.modules) && req.body.modules.length > 0
    ? req.body.modules
    : (req.body?.includedModules || ['organization', 'users', 'departments', 'locations', 'attendance', 'leaves']);
  const { payload, recordCounts } = await collectOrgBackupData(req.user.organizationId, modules);
  const serialized = JSON.stringify(payload);
  const fileSize = Buffer.byteLength(serialized, 'utf8');
  const checksumSha256 = crypto.createHash('sha256').update(serialized).digest('hex');

  const backup = await prisma.backupRecord.create({
    data: {
      organizationId: req.user.organizationId,
      type: req.body?.type || 'DATA_AND_DOCUMENTS',
      status: 'COMPLETED',
      fileSize,
      recordCounts,
      includedModules: modules,
      checksumSha256,
    },
  });
  return created(res, backup);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await prisma.backupRecord.deleteMany({
    where: { id: req.params.id, organizationId: req.user.organizationId },
  });
  return ok(res, { deleted: true });
}));

export default router;
