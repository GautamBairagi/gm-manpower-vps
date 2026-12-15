import { Models } from '../models/index.js';
import { asyncHandler, created, fail, ok } from '../utils/apiResponse.js';
import { deleteStoredAsset } from '../utils/cloudStorage.js';

const getOrgId = (req) => req.user?.organizationId || 'org-1';

// Work Calendars & Benefit Plans (tables removed)
export const getCalendars = asyncHandler(async (_req, res) => ok(res, []));
export const createCalendar = asyncHandler(async (_req, res) => fail(res, 'Calendars module is disabled', 410));
export const updateCalendar = asyncHandler(async (_req, res) => fail(res, 'Calendars module is disabled', 410));
export const deleteCalendar = asyncHandler(async (_req, res) => fail(res, 'Calendars module is disabled', 410));

export const getBenefits = asyncHandler(async (_req, res) => ok(res, []));
export const createBenefit = asyncHandler(async (_req, res) => fail(res, 'Benefits module is disabled', 410));
export const updateBenefit = asyncHandler(async (_req, res) => fail(res, 'Benefits module is disabled', 410));
export const deleteBenefit = asyncHandler(async (_req, res) => fail(res, 'Benefits module is disabled', 410));

// Announcements
export const getAnnouncements = asyncHandler(async (req, res) => {
  const items = await Models.Announcement.findMany({
    where: { organizationId: getOrgId(req) },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, items);
});

export const createAnnouncement = asyncHandler(async (req, res) => {
  const item = await Models.Announcement.create({
    data: { ...req.body, author: req.user.name, organizationId: getOrgId(req) },
  });
  return created(res, item);
});

const getManilaDateStr = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);

// Attendance Update / Delete
const parseAttendanceTime = (baseDateStr, val) => {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const s = String(val).trim();
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(s)) {
    const datePart = baseDateStr || getManilaDateStr();
    const d = new Date(`${datePart}T${s.length === 5 ? `${s}:00` : s}`);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export const createManualAttendance = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const { userId, date, clockIn, clockOut, status, mode, notes, locationId } = req.body;
  if (!userId) return fail(res, 'Employee is required', 400);

  const targetUser = await Models.User.findFirst({
    where: { id: userId, organizationId },
    select: { id: true, locationId: true },
  });
  if (!targetUser) return fail(res, 'Employee not found', 404);

  const baseDate = date || getManilaDateStr();
  const parsedIn = parseAttendanceTime(baseDate, clockIn) || new Date(`${baseDate}T09:00:00`);
  const parsedOut = clockOut ? parseAttendanceTime(baseDate, clockOut) : null;

  const item = await Models.AttendanceLog.create({
    data: {
      userId: targetUser.id,
      date: baseDate,
      clockIn: parsedIn,
      clockOut: parsedOut,
      status: status || 'Present',
      mode: mode || 'Office',
      notes: notes || null,
      locationId: locationId || targetUser.locationId || null,
    },
  });
  return created(res, item);
});

export const updateAttendance = asyncHandler(async (req, res) => {
  const existing = await Models.AttendanceLog.findUnique({ where: { id: req.params.id } });
  if (!existing) return fail(res, 'Attendance record not found', 404);

  const { status, mode, clockIn, clockOut, notes, locationId, date } = req.body;
  const baseDate = date || existing.date;
  const parsedIn = parseAttendanceTime(baseDate, clockIn);
  const parsedOut = parseAttendanceTime(baseDate, clockOut);

  const item = await Models.AttendanceLog.update({
    where: { id: req.params.id },
    data: {
      ...(status !== undefined ? { status } : {}),
      ...(mode !== undefined ? { mode } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(locationId !== undefined ? { locationId: locationId || null } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(parsedIn !== undefined && parsedIn !== null ? { clockIn: parsedIn } : {}),
      ...(parsedOut !== undefined ? { clockOut: parsedOut } : {}),
    },
  });
  return ok(res, item);
});

export const deleteAttendance = asyncHandler(async (req, res) => {
  const existing = await Models.AttendanceLog.findUnique({
    where: { id: req.params.id },
    select: { id: true, photoProof: true },
  });
  if (existing) {
    await Models.AttendanceLog.delete({ where: { id: existing.id } });
    if (existing.photoProof) {
      await deleteStoredAsset(existing.photoProof);
    }
  }
  return ok(res, { deleted: true });
});

// Integrations
export const getIntegrations = asyncHandler(async (req, res) => {
  const items = await Models.Integration.findMany({ where: { organizationId: getOrgId(req) } });
  return ok(res, items);
});

export const createIntegration = asyncHandler(async (req, res) => {
  const item = await Models.Integration.create({ data: { ...req.body, organizationId: getOrgId(req) } });
  return created(res, item);
});

export const updateIntegration = asyncHandler(async (req, res) => {
  const item = await Models.Integration.update({ where: { id: req.params.id }, data: req.body });
  return ok(res, item);
});

export const deleteIntegration = asyncHandler(async (req, res) => {
  await Models.Integration.deleteMany({ where: { id: req.params.id, organizationId: getOrgId(req) } });
  return ok(res, { deleted: true });
});

export const getReportSummary = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const [organization, users, departments, locations, shifts, policies, auditLogs, attendance, leaves] = await Promise.all([
    Models.Organization.findUnique({ where: { id: organizationId }, select: { id: true, name: true } }),
    Models.User.findMany({
      where: { organizationId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        status: true,
        isActive: true,
        avatar: true,
        createdAt: true,
        location: true,
        employeeProfile: {
          include: { department: true, location: true, shift: true },
        },
      },
    }),
    Models.Department.findMany({ where: { organizationId } }),
    Models.Location.findMany({ where: { organizationId } }),
    Models.Shift.findMany({ where: { organizationId }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }),
    Models.Policy.findMany({ where: { organizationId } }),
    Models.AuditLog.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    Models.AttendanceLog.findMany({ where: { user: { organizationId } }, orderBy: { clockIn: 'desc' }, take: 200 }),
    Models.LeaveRequest.findMany({ where: { user: { organizationId } }, orderBy: { createdAt: 'desc' }, take: 200 }),
  ]);

  return ok(res, {
    organization,
    users,
    departments,
    locations,
    shifts,
    policies,
    auditLogs,
    attendance,
    attendanceLogs: attendance,
    leaves,
    leaveRequests: leaves,
  });
});
