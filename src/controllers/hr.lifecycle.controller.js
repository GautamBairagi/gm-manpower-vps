import bcrypt from 'bcryptjs';
import { Models } from '../models/index.js';
import { prisma } from '../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../utils/apiResponse.js';
import { runPayrollForOrganization } from '../services/payroll.service.js';

const getOrgId = (req) => req.user?.organizationId || 'org-1';

// Interviews
export const getInterviews = asyncHandler(async (_req, res) => ok(res, []));

export const scheduleInterview = asyncHandler(async (_req, res) => fail(res, 'Interviews module is disabled', 410));

export const updateInterview = asyncHandler(async (_req, res) => fail(res, 'Interviews module is disabled', 410));

export const deleteInterview = asyncHandler(async (_req, res) => fail(res, 'Interviews module is disabled', 410));

// Offers
export const getOffers = asyncHandler(async (_req, res) => ok(res, []));

export const createOffer = asyncHandler(async (_req, res) => fail(res, 'Offers module is disabled', 410));

export const updateOffer = asyncHandler(async (_req, res) => fail(res, 'Offers module is disabled', 410));

export const deleteOffer = asyncHandler(async (_req, res) => fail(res, 'Offers module is disabled', 410));

// Onboarding
export const getOnboarding = asyncHandler(async (req, res) => {
  const items = await Models.OnboardingItem.findMany({
    where: { organizationId: getOrgId(req) },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, items);
});

export const createOnboarding = asyncHandler(async (req, res) => {
  const { name, email, role, department, location, joiningDate, status, progress, checklist } = req.body;
  const item = await Models.OnboardingItem.create({
    data: {
      name: name || 'New Hire',
      email: email || '',
      role: role || null,
      department: department || null,
      location: location || null,
      joiningDate: joiningDate ? new Date(joiningDate) : null,
      status: status || 'In Progress',
      progress: Number(progress) || 0,
      ...(checklist !== undefined ? { checklist } : {}),
      organizationId: getOrgId(req),
    },
  });
  return created(res, item);
});

export const updateOnboarding = asyncHandler(async (req, res) => {
  const { name, email, role, department, location, joiningDate, status, progress, checklist } = req.body;
  const item = await Models.OnboardingItem.update({
    where: { id: req.params.id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(email !== undefined ? { email } : {}),
      ...(role !== undefined ? { role } : {}),
      ...(department !== undefined ? { department } : {}),
      ...(location !== undefined ? { location } : {}),
      ...(joiningDate !== undefined ? { joiningDate: joiningDate ? new Date(joiningDate) : null } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(progress !== undefined ? { progress: Number(progress) || 0 } : {}),
      ...(checklist !== undefined ? { checklist } : {}),
    },
  });
  return ok(res, item);
});

export const deleteOnboarding = asyncHandler(async (req, res) => {
  await Models.OnboardingItem.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const promoteOnboarding = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const item = await Models.OnboardingItem.findUnique({ where: { id: req.params.id } });
  if (!item) return fail(res, 'Onboarding record not found', 404);

  const { employeeId, departmentId, managerId, joiningDate, password } = req.body || {};
  const trimmedPassword = typeof password === 'string' ? password.trim() : '';
  if (trimmedPassword && trimmedPassword.length < 6) {
    return fail(res, 'Password must be at least 6 characters', 400);
  }
  const rawName = String(item.name || 'Employee').trim();
  const slug = rawName.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'employee';
  const empId = String(employeeId || `EMP-${Date.now().toString().slice(-5)}`).trim();
  const normalizedEmail = String(item.email || `${slug}${empId}@company.com`).trim().toLowerCase();

  let resolvedDeptId = null;
  let resolvedDeptName = item.department || null;
  if (departmentId) {
    const dept = await prisma.department.findFirst({
      where: { organizationId, OR: [{ id: departmentId }, { name: String(departmentId).trim() }] },
    });
    if (dept) {
      resolvedDeptId = dept.id;
      resolvedDeptName = dept.name;
    }
  } else if (item.department) {
    const dept = await prisma.department.findFirst({
      where: { organizationId, name: String(item.department).trim() },
    });
    if (dept) resolvedDeptId = dept.id;
  }

  let resolvedLocId = null;
  if (item.location) {
    const loc = await prisma.location.findFirst({
      where: { organizationId, name: String(item.location).trim() },
    });
    if (loc) resolvedLocId = loc.id;
  }

  let resolvedManagerId = managerId || null;
  if (resolvedManagerId) {
    const mgrProfile = await prisma.employeeProfile.findFirst({
      where: { OR: [{ id: resolvedManagerId }, { userId: resolvedManagerId }] },
      select: { id: true },
    });
    resolvedManagerId = mgrProfile ? mgrProfile.id : null;
  }

  const parsedJoinDate = joiningDate ? new Date(joiningDate) : (item.joiningDate || new Date());
  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: { employeeProfile: true },
  });

  let user;
  if (!existingUser) {
    if (!trimmedPassword) {
      return fail(res, 'Employee password is required (min 6 characters)', 400);
    }
    const passwordHash = await bcrypt.hash(trimmedPassword, 10);
    user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        name: rawName,
        role: 'EMPLOYEE',
        status: 'Active',
        organizationId,
        locationId: resolvedLocId,
        customFields: { visiblePassword: trimmedPassword },
        employeeProfile: {
          create: {
            employeeId: empId,
            fullName: rawName,
            designation: item.role || 'Employee',
            employmentType: 'Full-time',
            joiningDate: parsedJoinDate,
            departmentId: resolvedDeptId,
            locationId: resolvedLocId,
            managerId: resolvedManagerId,
          },
        },
      },
      include: { employeeProfile: true },
    });
  } else {
    if (!existingUser.employeeProfile) {
      await prisma.employeeProfile.create({
        data: {
          userId: existingUser.id,
          employeeId: empId,
          fullName: rawName,
          designation: item.role || 'Employee',
          employmentType: 'Full-time',
          joiningDate: parsedJoinDate,
          departmentId: resolvedDeptId,
          locationId: resolvedLocId,
          managerId: resolvedManagerId,
        },
      });
    } else {
      await prisma.employeeProfile.update({
        where: { id: existingUser.employeeProfile.id },
        data: {
          ...(resolvedDeptId ? { departmentId: resolvedDeptId } : {}),
          ...(resolvedManagerId ? { managerId: resolvedManagerId } : {}),
          ...(parsedJoinDate ? { joiningDate: parsedJoinDate } : {}),
          ...(item.role ? { designation: item.role } : {}),
        },
      });
    }
    const existingCf = existingUser.customFields && typeof existingUser.customFields === 'object' ? existingUser.customFields : {};
    const nextPasswordHash = trimmedPassword ? await bcrypt.hash(trimmedPassword, 10) : undefined;
    user = await prisma.user.update({
      where: { id: existingUser.id },
      data: {
        organizationId: existingUser.organizationId || organizationId,
        role: existingUser.role === 'CANDIDATE' ? 'EMPLOYEE' : existingUser.role,
        status: 'Active',
        isActive: true,
        ...(nextPasswordHash ? { passwordHash: nextPasswordHash } : {}),
        ...(trimmedPassword
          ? { customFields: { ...existingCf, visiblePassword: trimmedPassword } }
          : {}),
      },
      include: { employeeProfile: true },
    });
  }

  await Models.OnboardingItem.update({
    where: { id: item.id },
    data: {
      email: normalizedEmail,
      status: 'Completed',
      progress: 100,
      joiningDate: parsedJoinDate,
      ...(resolvedDeptName ? { department: resolvedDeptName } : {}),
    },
  });

  return ok(res, { promoted: true, userId: user.id, employeeProfileId: user.employeeProfile?.id });
});

// Payroll Run & Finalize
export const runPayrollBatch = asyncHandler(async (_req, res) => fail(res, 'Payroll module is disabled', 410));

export const finalizePayroll = asyncHandler(async (_req, res) => fail(res, 'Payroll module is disabled', 410));

// Increment Requests
export const getIncrementRequests = asyncHandler(async (req, res) => {
  const items = await Models.IncrementRequest.findMany({
    where: { user: { organizationId: getOrgId(req) } },
    include: { user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, items);
});

export const reviewIncrementRequest = asyncHandler(async (req, res) => {
  const item = await Models.IncrementRequest.update({
    where: { id: req.params.id },
    data: { status: req.body.status },
  });
  return ok(res, item);
});

export const remindOnboardingManager = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const item = await Models.OnboardingItem.findFirst({ where: { id: req.params.id, organizationId } });
  if (!item) return fail(res, 'Onboarding record not found', 404);

  if (item.manager) {
    const managerUser = await prisma.user.findFirst({
      where: {
        organizationId,
        OR: [
          { name: item.manager },
          { employeeProfile: { is: { fullName: item.manager } } },
        ],
      },
      select: { id: true },
    });
    if (managerUser?.id) {
      await prisma.notification.create({
        data: {
          userId: managerUser.id,
          title: 'Onboarding Reminder',
          message: `Reminder: Please complete onboarding readiness for ${item.name}.`,
        },
      }).catch(() => {});
    }
  }
  return ok(res, { reminded: true });
});

export const confirmProbation = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const targetId = String(req.params.id);
  const user = await prisma.user.findFirst({
    where: {
      organizationId,
      OR: [{ id: targetId }, { employeeProfile: { is: { id: targetId } } }],
    },
    include: { employeeProfile: true },
  });
  if (!user) return fail(res, 'Employee not found', 404);

  const existingCf = user.customFields && typeof user.customFields === 'object' ? user.customFields : {};
  await prisma.user.update({
    where: { id: user.id },
    data: {
      customFields: {
        ...existingCf,
        probationStatus: 'CONFIRMED',
        probationConfirmedAt: new Date().toISOString(),
      },
    },
  });
  if (user.employeeProfile?.id) {
    await prisma.employeeProfile.update({
      where: { id: user.employeeProfile.id },
      data: { employmentType: 'Full-time' },
    });
  }
  return ok(res, { confirmed: true });
});

export const extendProbation = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const targetId = String(req.params.id);
  const months = Math.max(1, Number(req.body?.months) || 1);
  const user = await prisma.user.findFirst({
    where: {
      organizationId,
      OR: [{ id: targetId }, { employeeProfile: { is: { id: targetId } } }],
    },
  });
  if (!user) return fail(res, 'Employee not found', 404);

  const existingCf = user.customFields && typeof user.customFields === 'object' ? user.customFields : {};
  await prisma.user.update({
    where: { id: user.id },
    data: {
      customFields: {
        ...existingCf,
        probationStatus: 'EXTENDED',
        probationExtendedMonths: (Number(existingCf.probationExtendedMonths) || 0) + months,
      },
    },
  });
  return ok(res, { extended: true, months });
});
