import bcrypt from 'bcryptjs';
import { Models } from '../models/index.js';
import { prisma } from '../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../utils/apiResponse.js';
import { runPayrollForOrganization } from '../services/payroll.service.js';

const getOrgId = (req) => req.user?.organizationId || 'org-1';

// Interviews
export const getInterviews = asyncHandler(async (req, res) => {
  const items = await Models.Interview.findMany({
    where: { organizationId: getOrgId(req) },
    orderBy: { scheduledAt: 'asc' },
  });
  return ok(res, items);
});

export const scheduleInterview = asyncHandler(async (req, res) => {
  const item = await Models.Interview.create({
    data: {
      ...req.body,
      scheduledAt: new Date(req.body.scheduledAt || Date.now()),
      organizationId: getOrgId(req),
    },
  });
  return created(res, item);
});

export const updateInterview = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.scheduledAt) data.scheduledAt = new Date(data.scheduledAt);
  const item = await Models.Interview.update({ where: { id: req.params.id }, data });
  return ok(res, item);
});

export const deleteInterview = asyncHandler(async (req, res) => {
  await Models.Interview.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

// Offers
export const getOffers = asyncHandler(async (req, res) => {
  const items = await Models.OfferLetter.findMany({
    where: { organizationId: getOrgId(req) },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, items);
});

export const createOffer = asyncHandler(async (req, res) => {
  const item = await Models.OfferLetter.create({
    data: {
      ...req.body,
      salary: Number(req.body.salary) || 0,
      joiningDate: req.body.joiningDate ? new Date(req.body.joiningDate) : null,
      organizationId: getOrgId(req),
    },
  });
  return created(res, item);
});

export const updateOffer = asyncHandler(async (req, res) => {
  const data = { ...req.body };
  if (data.joiningDate) data.joiningDate = new Date(data.joiningDate);
  const item = await Models.OfferLetter.update({ where: { id: req.params.id }, data });
  return ok(res, item);
});

export const deleteOffer = asyncHandler(async (req, res) => {
  await Models.OfferLetter.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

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
  const plainPassword = trimmedPassword || 'Password@123';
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
    const passwordHash = await bcrypt.hash(plainPassword, 10);
    user = await prisma.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        name: rawName,
        role: 'EMPLOYEE',
        status: 'Active',
        organizationId,
        locationId: resolvedLocId,
        customFields: { visiblePassword: plainPassword },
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
        ...(trimmedPassword || !existingCf.visiblePassword
          ? { customFields: { ...existingCf, visiblePassword: trimmedPassword || existingCf.visiblePassword || 'Password@123' } }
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
export const runPayrollBatch = asyncHandler(async (req, res) => {
  const snapshots = await runPayrollForOrganization({
    organizationId: getOrgId(req),
    month: req.body?.month,
    year: req.body?.year,
  });
  return created(res, snapshots);
});

export const finalizePayroll = asyncHandler(async (req, res) => {
  const snap = await Models.PayrollSnapshot.update({
    where: { id: req.params.id },
    data: { status: 'Paid' },
  });
  return ok(res, snap);
});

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
