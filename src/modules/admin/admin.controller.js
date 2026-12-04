import bcrypt from 'bcryptjs';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { recordAuditLog } from '../../utils/auditLogger.js';
import { serializeAttendance, serializeUser } from '../../utils/serializers.js';

const getOrgId = (req) => req.user?.organizationId;

const ROLE_ALIASES = {
  ADMIN: 'ADMIN',
  HR: 'HR',
  'HR MANAGER': 'HR',
  MANAGER: 'MANAGER',
  EMPLOYEE: 'EMPLOYEE',
};

const normalizeRole = (role, fallback = 'EMPLOYEE') => {
  if (!role) return fallback;
  const key = String(role).trim().toUpperCase();
  return ROLE_ALIASES[key] || fallback;
};

const resolveDepartmentId = async (organizationId, departmentId, departmentName) => {
  if (departmentId) return departmentId;
  if (!departmentName || !organizationId) return null;
  const dept = await prisma.department.findFirst({
    where: { organizationId, name: String(departmentName).trim() },
    select: { id: true },
  });
  return dept?.id || null;
};

const resolveLocationId = async (organizationId, locationId, locationName) => {
  if (locationId) return locationId;
  if (!locationName || !organizationId) return null;
  const loc = await prisma.location.findFirst({
    where: { organizationId, name: String(locationName).trim() },
    select: { id: true },
  });
  return loc?.id || null;
};

export const getDashboardStats = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];

  const [totalEmployees, activeEmployees, totalDepartments, totalLocations, presentToday, onLeaveToday, recentLogs] = await Promise.all([
    prisma.user.count({ where: { organizationId, employeeProfile: { isNot: null } } }),
    prisma.user.count({ where: { organizationId, employeeProfile: { isNot: null }, isActive: true } }),
    prisma.department.count({ where: { organizationId } }),
    prisma.location.count({ where: { organizationId } }),
    prisma.attendanceLog.count({ where: { user: { organizationId }, date: todayStr } }),
    prisma.leaveRequest.count({
      where: {
        user: { organizationId },
        status: 'APPROVED',
        startDate: { lte: now },
        endDate: { gte: now },
      },
    }),
    prisma.attendanceLog.findMany({
      where: { user: { organizationId } },
      select: { date: true },
      orderBy: { clockIn: 'desc' },
      take: 200,
    }),
  ]);
  const openPositions = 0;

  const countsByDate = {};
  for (const l of recentLogs) {
    countsByDate[l.date] = (countsByDate[l.date] || 0) + 1;
  }

  const weeklyAttendance = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setDate(now.getDate() - (6 - i));
    const iso = d.toISOString().split('T')[0];
    const count = countsByDate[iso] || 0;
    const pct = totalEmployees > 0 ? Math.min(100, Math.round((count / totalEmployees) * 100)) : 0;
    return {
      label: d.toLocaleDateString('en-US', { weekday: 'narrow' }),
      date: iso,
      count,
      pct,
    };
  });

  return ok(res, {
    totalEmployees,
    activeEmployees,
    totalDepartments,
    totalLocations,
    presentToday,
    onLeaveToday,
    openPositions,
    weeklyAttendance,
  });
});

const serializeOrganization = (org) => {
  if (!org) return org;
  const extra = org.settings && typeof org.settings === 'object' ? org.settings : {};
  return {
    ...org,
    legalName: extra.legalName ?? '',
    websiteUrl: extra.websiteUrl ?? '',
    taxId: extra.taxId ?? '',
    primaryEmail: extra.primaryEmail ?? '',
    supportPhone: extra.supportPhone ?? '',
    timezone: extra.timezone ?? '',
    currency: extra.currency ?? '',
    address: extra.address ?? '',
  };
};

export const getOrganization = asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: getOrgId(req) } });
  return ok(res, serializeOrganization(org));
});

export const updateOrganization = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const existing = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!existing) return fail(res, 'Organization not found', 404);

  const {
    name,
    industry,
    companySize,
    country,
    logoUrl,
    status,
    plan,
    setupComplete,
    fieldConfig,
    customFields,
    settings,
    legalName,
    websiteUrl,
    taxId,
    primaryEmail,
    supportPhone,
    timezone,
    currency,
    address,
  } = req.body;

  const existingSettings = existing.settings && typeof existing.settings === 'object' ? existing.settings : {};
  const mergedSettings = {
    ...existingSettings,
    ...(settings && typeof settings === 'object' ? settings : {}),
    ...(legalName !== undefined ? { legalName } : {}),
    ...(websiteUrl !== undefined ? { websiteUrl } : {}),
    ...(taxId !== undefined ? { taxId } : {}),
    ...(primaryEmail !== undefined ? { primaryEmail } : {}),
    ...(supportPhone !== undefined ? { supportPhone } : {}),
    ...(timezone !== undefined ? { timezone } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(address !== undefined ? { address } : {}),
  };

  const org = await prisma.organization.update({
    where: { id: organizationId },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(industry !== undefined ? { industry } : {}),
      ...(companySize !== undefined ? { companySize } : {}),
      ...(country !== undefined ? { country } : {}),
      ...(logoUrl !== undefined ? { logoUrl } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(plan !== undefined ? { plan } : {}),
      ...(setupComplete !== undefined ? { setupComplete } : {}),
      ...(fieldConfig !== undefined ? { fieldConfig } : {}),
      ...(customFields !== undefined ? { customFields } : {}),
      settings: mergedSettings,
    },
  });
  return ok(res, serializeOrganization(org));
});

// Departments
export const getDepartments = asyncHandler(async (req, res) => {
  const departments = await prisma.department.findMany({
    where: { organizationId: getOrgId(req) },
    include: { _count: { select: { employees: true } } },
    orderBy: { name: 'asc' },
  });
  return ok(res, departments);
});

export const createDepartment = asyncHandler(async (req, res) => {
  const dept = await prisma.department.create({
    data: { ...req.body, organizationId: getOrgId(req) },
  });
  return created(res, dept);
});

export const updateDepartment = asyncHandler(async (req, res) => {
  const dept = await prisma.department.update({
    where: { id: req.params.id },
    data: req.body,
  });
  return ok(res, dept);
});

export const deleteDepartment = asyncHandler(async (req, res) => {
  await prisma.department.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

// Locations & Geofencing
export const getLocations = asyncHandler(async (req, res) => {
  const locations = await prisma.location.findMany({
    where: { organizationId: getOrgId(req) },
    orderBy: { name: 'asc' },
  });
  return ok(res, locations);
});

export const createLocation = asyncHandler(async (req, res) => {
  const loc = await prisma.location.create({
    data: { ...req.body, organizationId: getOrgId(req) },
  });
  return created(res, loc);
});

export const updateLocation = asyncHandler(async (req, res) => {
  const loc = await prisma.location.update({
    where: { id: req.params.id },
    data: req.body,
  });
  return ok(res, loc);
});

export const deleteLocation = asyncHandler(async (req, res) => {
  await prisma.location.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

// Users & Employees (with search, role/status/location filter, and pagination)
export const getAllUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip, search } = parsePagination(req.query);
  const { role, status, locationId, includeSystem } = req.query;

  const where = {
    organizationId: getOrgId(req),
    ...(includeSystem === 'true'
      ? {}
      : { employeeProfile: { isNot: null } }),
    ...(role ? { role: normalizeRole(role) } : {}),
    ...(status ? { status: String(status) } : {}),
    ...(locationId ? { locationId: String(locationId) } : {}),
    ...(search
      ? {
        OR: [
          { name: { contains: search } },
          { email: { contains: search } },
        ],
      }
      : {}),
  };

  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isActive: true,
        status: true,
        avatar: true,
        lastLoginAt: true,
        locationId: true,
        location: true,
        customFields: true,
        documents: true,
        employeeProfile: { include: { department: true, location: true, shift: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);

  return ok(res, users.map(serializeUser), { pagination: buildPaginationMeta(total, page, limit) });
});

export const getUserById = asyncHandler(async (req, res) => {
  const user = await prisma.user.findFirst({
    where: { id: req.params.id, organizationId: getOrgId(req) },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
      status: true,
      avatar: true,
      lastLoginAt: true,
      locationId: true,
      location: true,
      customFields: true,
      documents: true,
      employeeProfile: { include: { department: true, location: true, shift: true } },
      createdAt: true,
      updatedAt: true,
    },
  });
  if (!user) return fail(res, 'User not found', 404);
  return ok(res, serializeUser(user));
});

export const createUser = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const {
    email,
    password,
    name,
    role = 'EMPLOYEE',
    phone,
    designation,
    departmentId,
    department,
    locationId,
    location,
    employeeId,
    empId,
    employmentType,
    empType,
    joiningDate,
    joinDate,
    baseSalary,
    shiftId,
    overtimePolicyId,
    managerId,
    avatar,
    img,
    status,
    customFields,
  } = req.body;
  if (!email) return fail(res, 'Email is required', 400);

  const normalizedEmail = String(email).trim().toLowerCase();
  const exists = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (exists) return fail(res, 'User with this email already exists', 409);

  const passwordHash = await bcrypt.hash(password || 'Password@123', 10);
  const generatedEmpId = employeeId || empId || `EMP-${Date.now().toString().slice(-5)}`;
  const resolvedDeptId = await resolveDepartmentId(organizationId, departmentId, department);
  const resolvedLocId = await resolveLocationId(organizationId, locationId, location);
  const parsedJoinDate = joiningDate || joinDate ? new Date(joiningDate || joinDate) : null;
  const resolvedRole = normalizeRole(role, 'EMPLOYEE');
  const displayName = name || normalizedEmail.split('@')[0];

  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      passwordHash,
      name: displayName,
      role: resolvedRole,
      status: status || 'Active',
      avatar: avatar || img || null,
      organizationId,
      locationId: resolvedLocId,
      customFields: customFields || {},
      employeeProfile: {
        create: {
          employeeId: generatedEmpId,
          fullName: displayName,
          phone: phone || null,
          designation: designation || 'Team Member',
          employmentType: employmentType || empType || 'Full-time',
          joiningDate: parsedJoinDate && !Number.isNaN(parsedJoinDate.getTime()) ? parsedJoinDate : null,
          baseSalary: Number(baseSalary) || 0,
          departmentId: resolvedDeptId,
          locationId: resolvedLocId,
          shiftId: shiftId || null,
          overtimePolicyId: overtimePolicyId || null,
          managerId: managerId || null,
        },
      },
    },
    include: { location: true, employeeProfile: { include: { department: true, location: true, shift: true } } },
  });

  return created(res, serializeUser(user));
});

export const updateUser = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const {
    name,
    role,
    isActive,
    status,
    locationId,
    location,
    customFields,
    phone,
    designation,
    departmentId,
    department,
    employmentType,
    empType,
    joiningDate,
    joinDate,
    employeeId,
    empId,
    baseSalary,
    shiftId,
    overtimePolicyId,
    managerId,
    avatar,
    img,
  } = req.body;

  const existing = await prisma.user.findUnique({
    where: { id: req.params.id },
    include: { employeeProfile: true },
  });
  if (!existing) return fail(res, 'User not found', 404);

  const resolvedDeptId =
    departmentId !== undefined || department !== undefined
      ? await resolveDepartmentId(organizationId, departmentId, department)
      : undefined;
  const resolvedLocId =
    locationId !== undefined || location !== undefined
      ? await resolveLocationId(organizationId, locationId, location)
      : undefined;
  const resolvedEmpType = employmentType !== undefined ? employmentType : empType;
  const rawJoinDate = joiningDate !== undefined ? joiningDate : joinDate;
  const parsedJoinDate = rawJoinDate ? new Date(rawJoinDate) : undefined;
  const resolvedEmpId = employeeId !== undefined ? employeeId : empId;
  const resolvedAvatar = avatar !== undefined ? avatar : img;

  const profileData = {
    ...(name !== undefined ? { fullName: name } : {}),
    ...(phone !== undefined ? { phone } : {}),
    ...(designation !== undefined ? { designation } : {}),
    ...(resolvedDeptId !== undefined ? { departmentId: resolvedDeptId } : {}),
    ...(resolvedLocId !== undefined ? { locationId: resolvedLocId } : {}),
    ...(resolvedEmpType !== undefined ? { employmentType: resolvedEmpType } : {}),
    ...(parsedJoinDate && !Number.isNaN(parsedJoinDate.getTime()) ? { joiningDate: parsedJoinDate } : {}),
    ...(resolvedEmpId !== undefined ? { employeeId: resolvedEmpId } : {}),
    ...(baseSalary !== undefined ? { baseSalary: Number(baseSalary) || 0 } : {}),
    ...(shiftId !== undefined ? { shiftId: shiftId || null } : {}),
    ...(overtimePolicyId !== undefined ? { overtimePolicyId: overtimePolicyId || null } : {}),
    ...(managerId !== undefined ? { managerId: managerId || null } : {}),
  };

  const user = await prisma.user.update({
    where: { id: req.params.id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(role !== undefined ? { role: normalizeRole(role, existing.role) } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
      ...(status !== undefined ? { status, isActive: status !== 'Inactive' } : {}),
      ...(resolvedLocId !== undefined ? { locationId: resolvedLocId } : {}),
      ...(resolvedAvatar !== undefined ? { avatar: resolvedAvatar } : {}),
      ...(customFields !== undefined ? { customFields } : {}),
      ...(existing.employeeProfile && Object.keys(profileData).length > 0
        ? { employeeProfile: { update: profileData } }
        : {}),
    },
    include: { location: true, employeeProfile: { include: { department: true, location: true, shift: true } } },
  });

  return ok(res, serializeUser(user));
});

export const toggleUserActive = asyncHandler(async (req, res) => {
  const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!existing) return fail(res, 'User not found', 404);

  const nextActive = !existing.isActive;
  const updated = await prisma.user.update({
    where: { id: req.params.id },
    data: { isActive: nextActive, status: nextActive ? 'Active' : 'Inactive' },
  });
  const { passwordHash: _ignored, ...safeUser } = updated;
  return ok(res, safeUser);
});

export const deleteUser = asyncHandler(async (req, res) => {
  await prisma.user.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

// Shifts & Overtime & Holidays & Calendars
export const getShifts = asyncHandler(async (req, res) => {
  const shifts = await prisma.shift.findMany({
    where: { organizationId: getOrgId(req) },
    include: { _count: { select: { employees: true } } },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
  });
  return ok(res, shifts);
});
export const createShift = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const { name, startTime, endTime, breakDurationMin, workingHoursMin, graceInMin, graceOutMin, isDefault } = req.body;
  if (isDefault) {
    await prisma.shift.updateMany({ where: { organizationId }, data: { isDefault: false } });
  }
  const shift = await prisma.shift.create({
    data: {
      name: name || 'Shift',
      startTime: startTime || '09:00',
      endTime: endTime || '18:00',
      breakDurationMin: Number(breakDurationMin ?? 60),
      workingHoursMin: Number(workingHoursMin ?? 480),
      graceInMin: Number(graceInMin ?? 15),
      graceOutMin: Number(graceOutMin ?? 15),
      isDefault: Boolean(isDefault),
      organizationId,
    },
    include: { _count: { select: { employees: true } } },
  });
  return created(res, shift);
});
export const updateShift = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const { name, startTime, endTime, breakDurationMin, workingHoursMin, graceInMin, graceOutMin, isDefault } = req.body;
  if (isDefault === true) {
    await prisma.shift.updateMany({
      where: { organizationId, id: { not: req.params.id } },
      data: { isDefault: false },
    });
  }
  const shift = await prisma.shift.update({
    where: { id: req.params.id },
    data: {
      ...(name !== undefined ? { name } : {}),
      ...(startTime !== undefined ? { startTime } : {}),
      ...(endTime !== undefined ? { endTime } : {}),
      ...(breakDurationMin !== undefined ? { breakDurationMin: Number(breakDurationMin) } : {}),
      ...(workingHoursMin !== undefined ? { workingHoursMin: Number(workingHoursMin) } : {}),
      ...(graceInMin !== undefined ? { graceInMin: Number(graceInMin) } : {}),
      ...(graceOutMin !== undefined ? { graceOutMin: Number(graceOutMin) } : {}),
      ...(isDefault !== undefined ? { isDefault: Boolean(isDefault) } : {}),
    },
    include: { _count: { select: { employees: true } } },
  });
  return ok(res, shift);
});
export const deleteShift = asyncHandler(async (req, res) => {
  await prisma.shift.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getOvertimePolicies = asyncHandler(async (req, res) => {
  const items = await prisma.overtimePolicy.findMany({ where: { organizationId: getOrgId(req) } });
  return ok(res, items);
});
export const createOvertimePolicy = asyncHandler(async (req, res) => {
  const item = await prisma.overtimePolicy.create({ data: { ...req.body, organizationId: getOrgId(req) } });
  return created(res, item);
});
export const updateOvertimePolicy = asyncHandler(async (req, res) => {
  const item = await prisma.overtimePolicy.update({ where: { id: req.params.id }, data: req.body });
  return ok(res, item);
});
export const deleteOvertimePolicy = asyncHandler(async (req, res) => {
  await prisma.overtimePolicy.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getHolidays = asyncHandler(async (_req, res) => ok(res, []));
export const createHoliday = asyncHandler(async (_req, res) => fail(res, 'Holidays module is disabled', 410));
export const deleteHoliday = asyncHandler(async (_req, res) => fail(res, 'Holidays module is disabled', 410));

// Policies, Roles, Attendance, Audit Logs
const serializePolicy = (item) => {
  let meta = {};
  if (item.summary && typeof item.summary === 'string' && item.summary.startsWith('{')) {
    try {
      meta = JSON.parse(item.summary) || {};
    } catch {
      meta = { description: item.summary };
    }
  } else if (item.summary) {
    meta = { description: item.summary };
  }
  return {
    ...item,
    name: item.title,
    requiresSignature: Boolean(item.mandatory),
    description: meta.description || '',
    department: meta.department || 'All',
    owner: meta.owner || 'HR Dept',
    expiryDate: meta.expiryDate || '',
    pdfName: meta.pdfName || '',
    pdfData: meta.pdfData || '',
    date: item.effectiveDate ? new Date(item.effectiveDate).toISOString().split('T')[0] : '',
    acknowledgments: String(item._count?.acknowledgements ?? 0),
  };
};

const buildPolicyData = (body = {}) => {
  const title = body.title || body.name;
  const effectiveRaw = body.effectiveDate || body.date;
  const metaPayload = {
    description: body.description ?? body.summary ?? '',
    department: body.department || '',
    owner: body.owner || '',
    expiryDate: body.expiryDate || '',
    pdfName: body.pdfName || '',
    pdfData: body.pdfData || '',
  };
  return {
    ...(title !== undefined ? { title: String(title).trim() } : {}),
    ...(body.category !== undefined ? { category: body.category || 'General' } : {}),
    ...(body.version !== undefined ? { version: String(body.version || '1.0') } : {}),
    ...(effectiveRaw !== undefined ? { effectiveDate: effectiveRaw ? new Date(effectiveRaw) : null } : {}),
    ...(body.status !== undefined ? { status: body.status || 'Active' } : {}),
    ...(body.mandatory !== undefined || body.requiresSignature !== undefined
      ? { mandatory: Boolean(body.mandatory ?? body.requiresSignature) }
      : {}),
    summary: JSON.stringify(metaPayload),
  };
};

export const getPolicies = asyncHandler(async (req, res) => {
  const items = await prisma.policy.findMany({
    where: { organizationId: getOrgId(req) },
    include: { _count: { select: { acknowledgements: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, items.map(serializePolicy));
});
export const createPolicy = asyncHandler(async (req, res) => {
  const data = buildPolicyData(req.body);
  if (!data.title) return fail(res, 'Policy title/name is required', 400);
  if (!data.category) data.category = 'General';
  const item = await prisma.policy.create({
    data: { ...data, organizationId: getOrgId(req) },
    include: { _count: { select: { acknowledgements: true } } },
  });
  return created(res, serializePolicy(item));
});
export const updatePolicy = asyncHandler(async (req, res) => {
  const data = buildPolicyData(req.body);
  const item = await prisma.policy.update({
    where: { id: req.params.id },
    data,
    include: { _count: { select: { acknowledgements: true } } },
  });
  return ok(res, serializePolicy(item));
});
export const deletePolicy = asyncHandler(async (req, res) => {
  await prisma.policy.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getRoles = asyncHandler(async (req, res) => {
  const items = await prisma.roleDefinition.findMany({ where: { organizationId: getOrgId(req) } });
  return ok(res, items);
});
export const createRole = asyncHandler(async (req, res) => {
  const item = await prisma.roleDefinition.create({ data: { ...req.body, organizationId: getOrgId(req) } });
  return created(res, item);
});
export const updateRole = asyncHandler(async (req, res) => {
  const item = await prisma.roleDefinition.update({ where: { id: req.params.id }, data: req.body });
  return ok(res, item);
});
export const deleteRole = asyncHandler(async (req, res) => {
  await prisma.roleDefinition.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getAllAttendance = asyncHandler(async (req, res) => {
  const { page, limit, skip, search } = parsePagination(req.query);
  const { date, status, locationId } = req.query;

  const where = {
    user: {
      organizationId: getOrgId(req),
      ...(search ? { OR: [{ name: { contains: search } }, { email: { contains: search } }] } : {}),
    },
    ...(date ? { date: String(date) } : {}),
    ...(status ? { status: String(status) } : {}),
    ...(locationId ? { locationId: String(locationId) } : {}),
  };

  const [logs, total] = await Promise.all([
    prisma.attendanceLog.findMany({
      where,
      include: { user: { select: { id: true, name: true, email: true, employeeProfile: true } }, location: true },
      orderBy: { clockIn: 'desc' },
      skip,
      take: limit,
    }),
    prisma.attendanceLog.count({ where }),
  ]);
  return ok(res, logs.map(serializeAttendance), { pagination: buildPaginationMeta(total, page, limit) });
});

export const getAuditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip, search } = parsePagination(req.query);
  const { module, level } = req.query;

  const where = {
    organizationId: getOrgId(req),
    ...(module ? { module: String(module) } : {}),
    ...(level ? { level: String(level) } : {}),
    ...(search ? { OR: [{ action: { contains: search } }, { actor: { contains: search } }, { details: { contains: search } }] } : {}),
  };

  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return ok(res, logs.map(serializeAttendance), { pagination: buildPaginationMeta(total, page, limit) });
});

export const updateHoliday = asyncHandler(async (_req, res) => fail(res, 'Holidays module is disabled', 410));

export const duplicateRole = asyncHandler(async (req, res) => {
  const orig = await prisma.roleDefinition.findUnique({ where: { id: req.params.id } });
  if (!orig) return fail(res, 'Role not found', 404);
  const copy = await prisma.roleDefinition.create({
    data: {
      organizationId: getOrgId(req),
      name: `${orig.name} Copy`,
      description: orig.description,
      permissions: orig.permissions,
      isSystem: false,
    },
  });
  return created(res, copy);
});

export const uploadOrganizationLogo = asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, 'Logo image file is required', 400);
  const logoUrl = `/uploads/${req.file.filename}`;
  await prisma.organization.update({
    where: { id: getOrgId(req) },
    data: { logoUrl },
  });
  await recordAuditLog({
    organizationId: getOrgId(req),
    action: 'ORG_LOGO_UPDATED',
    module: 'Organization',
    actor: req.user.name,
  });
  return ok(res, { logoUrl, url: logoUrl });
});

export const deleteOrganizationLogo = asyncHandler(async (req, res) => {
  await prisma.organization.update({
    where: { id: getOrgId(req) },
    data: { logoUrl: null },
  });
  return ok(res, { deleted: true });
});
