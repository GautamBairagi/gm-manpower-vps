import { Models } from '../models/index.js';

export const ROLE_MODULES = {
  ADMIN: [
    'dashboard', 'org_setup', 'departments', 'locations', 'users',
    'roles_permissions', 'shift_management', 'overtime_rules', 'compliance',
    'resignations', 'reimbursements', 'approval_workflows', 'audit_logs', 'reports', 'settings',
  ],
  HR: ['dashboard', 'onboarding', 'offboarding_resignations', 'approvals', 'reports', 'messages'],
  MANAGER: [
    'dashboard', 'team_members', 'attendance_review', 'leave_approval',
    'kpi_tracking', 'tasks', 'reviews', 'team_resignations', 'reimbursements', 'reports',
  ],
  EMPLOYEE: [
    'dashboard', 'profile', 'attendance', 'leave', 'documents',
    'performance', 'help_desk', 'compliance', 'resignation',
  ],
  CANDIDATE: ['dashboard', 'notifications', 'settings'],
};

const DEFAULT_ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'manage'];

export const buildRolePermissions = (role) => {
  const upper = String(role || 'EMPLOYEE').toUpperCase();
  if (upper === 'ADMIN') return 'FULL_ACCESS';

  const modules = ROLE_MODULES[upper] || ROLE_MODULES.EMPLOYEE;
  const perms = {};
  for (const mod of modules) {
    perms[mod] = DEFAULT_ACTIONS;
  }
  return perms;
};

export const resolveUserPermissions = async (user) => {
  const upperRole = String(user.role || 'EMPLOYEE').toUpperCase();
  if (upperRole === 'ADMIN') {
    return 'FULL_ACCESS';
  }

  let basePerms = null;
  if (user.organizationId) {
    const customRole = await Models.RoleDefinition.findFirst({
      where: {
        organizationId: user.organizationId,
        archived: false,
        name: { equals: upperRole },
      },
    });
    if (customRole?.permissions && Object.keys(customRole.permissions).length > 0) {
      basePerms = { ...customRole.permissions };
    }
  }

  if (!basePerms) {
    basePerms = buildRolePermissions(upperRole);
  }

  const userPerms = user.customFields && typeof user.customFields === 'object' ? user.customFields.permissions : null;
  if (!userPerms || typeof userPerms !== 'object') {
    return basePerms;
  }

  const merged = { ...basePerms };
  const applyModules = (enabled, modules) => {
    for (const mod of modules) {
      if (enabled === true) {
        if (!merged[mod]) merged[mod] = DEFAULT_ACTIONS;
      } else if (enabled === false) {
        delete merged[mod];
      }
    }
  };

  applyModules(userPerms.adminSettings, ['org_setup', 'departments', 'locations', 'settings']);
  applyModules(userPerms.employeeManagement, ['users']);
  applyModules(userPerms.reportingAccess, ['reports']);
  applyModules(userPerms.leaveApproval, ['approvals', 'leave_approval']);
  applyModules(userPerms.attendanceManagement, ['shift_management', 'attendance_review']);

  return merged;
};
