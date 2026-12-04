import path from 'node:path';
import fs from 'node:fs';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { evaluateGeofence } from '../../utils/geofence.js';
import { serializeAttendance, serializeUser } from '../../utils/serializers.js';

export const getDashboard = asyncHandler(async (req, res) => {
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];

  // Compute Monday..Friday date strings for the current week
  const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(now.getDate() + diffToMon);
  const weekDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((label, idx) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + idx);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return { label, dateStr: `${yyyy}-${mm}-${dd}` };
  });

  const [todayAttendance, weekLogs, tasks, goals, leaves, approvedLeaves, announcements] = await Promise.all([
    prisma.attendanceLog.findFirst({
      where: { userId: req.user.id, date: todayStr },
      orderBy: { clockIn: 'desc' },
    }),
    prisma.attendanceLog.findMany({
      where: { userId: req.user.id, date: { in: weekDays.map((w) => w.dateStr) } },
    }),
    prisma.task.findMany({
      where: { assigneeId: req.user.employeeProfile?.id || '' },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.performanceGoal.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    prisma.leaveRequest.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    prisma.leaveRequest.findMany({
      where: { userId: req.user.id, status: 'APPROVED' },
    }),
    prisma.announcement.findMany({
      where: { organizationId: req.user.organizationId || '' },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
  ]);

  const used = (type) =>
    approvedLeaves
      .filter((l) => String(l.leaveType).toLowerCase().includes(type))
      .reduce((sum, l) => sum + (Number(l.totalDays) || 0), 0);

  const emp = req.user.employeeProfile;
  const employeeSummary = {
    id: emp?.id || req.user.id,
    name: emp?.fullName || req.user.name,
    avatar: req.user.avatar || null,
    designation: emp?.designation || req.user.role || 'Team Member',
    department: emp?.department?.name || 'Unassigned',
    departmentDetails: emp?.department || null,
    location: emp?.location?.name || req.user.location?.name || '',
    locationDetails: emp?.location || req.user.location || null,
    employeeCode: emp?.employeeId || '—',
    shift: emp?.shift ? `${emp.shift.name} (${emp.shift.startTime} - ${emp.shift.endTime})` : 'No Shift Assigned',
    shiftDetails: emp?.shift || null,
  };

  const weeklyHours = weekDays.map(({ label, dateStr }) => {
    const dayLogs = weekLogs.filter((l) => l.date === dateStr);
    const totalMs = dayLogs.reduce((sum, l) => {
      if (!l.clockIn) return sum;
      const start = new Date(l.clockIn).getTime();
      const end = l.clockOut
        ? new Date(l.clockOut).getTime()
        : (dateStr === todayStr ? now.getTime() : start);
      return sum + Math.max(0, end - start);
    }, 0);
    const hours = Number((totalMs / 3600000).toFixed(1));
    return { day: label, hours, logged: dayLogs.length > 0 };
  });

  return ok(res, {
    employee: employeeSummary,
    locationDetails: req.user.location,
    attendance: {
      isClockedIn: Boolean(todayAttendance && !todayAttendance.clockOut),
      clockInTime: todayAttendance?.clockIn || null,
      mode: todayAttendance?.mode || 'App Geo Check-in',
      weeklyHours,
    },
    leaveBalance: {
      sick: Math.max(0, 6 - used('sick')),
      annual: Math.max(0, 12 - used('annual')),
      casual: Math.max(0, 5 - used('casual')),
      unpaid: used('unpaid'),
    },
    tasks,
    goals,
    leaves,
    announcements,
  });
});

export const getProfile = asyncHandler(async (req, res) => {
  return ok(res, serializeUser(req.user));
});

export const updateProfile = asyncHandler(async (req, res) => {
  const { name, phone } = req.body;
  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      ...(name ? { name } : {}),
      ...(req.user.employeeProfile && (name || phone)
        ? {
            employeeProfile: {
              update: {
                ...(name ? { fullName: name } : {}),
                ...(phone ? { phone } : {}),
              },
            },
          }
        : {}),
    },
    include: { employeeProfile: true, location: true },
  });
  const { passwordHash: _ignored, ...safeUser } = updated;
  return ok(res, safeUser);
});

// Geo-Tagged Attendance
export const clockIn = asyncHandler(async (req, res) => {
  const { locationId, latitude, longitude, mode, photoProof, notes } = req.body;
  const targetLocationId = locationId || req.user.locationId;
  const location = targetLocationId
    ? await prisma.location.findUnique({ where: { id: targetLocationId } })
    : null;

  const { geofenceStatus, geofenceDistanceMeters } = evaluateGeofence(latitude, longitude, location);
  const now = new Date();
  const dateStr = now.toISOString().split('T')[0];

  const assignedShift = req.user.employeeProfile?.shift
    || (req.user.organizationId
      ? await prisma.shift.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : null);

  let computedStatus = 'Present';
  if (assignedShift?.startTime) {
    const [sh, sm] = String(assignedShift.startTime).split(':').map(Number);
    if (!Number.isNaN(sh) && !Number.isNaN(sm)) {
      const shiftStartMin = sh * 60 + sm;
      const graceInMin = Number(assignedShift.graceInMin ?? 15);
      const nowMin = now.getHours() * 60 + now.getMinutes();
      if (nowMin > shiftStartMin + graceInMin) {
        computedStatus = 'Late';
      }
    }
  } else {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin > 9 * 60 + 15) {
      computedStatus = 'Late';
    }
  }

  const log = await prisma.attendanceLog.create({
    data: {
      userId: req.user.id,
      locationId: location?.id || null,
      date: dateStr,
      clockIn: now,
      status: computedStatus,
      mode: mode || 'App Geo Check-in',
      latitude: latitude != null ? Number(latitude) : null,
      longitude: longitude != null ? Number(longitude) : null,
      geofenceStatus,
      geofenceDistanceMeters,
      photoProof: photoProof || null,
      notes: notes || null,
    },
    include: { location: true },
  });

  return created(res, log);
});

export const clockOut = asyncHandler(async (req, res) => {
  const active = await prisma.attendanceLog.findFirst({
    where: { userId: req.user.id, clockOut: null },
    orderBy: { clockIn: 'desc' },
  });

  if (!active) {
    return ok(res, { isClockedIn: false, status: 'Not Clocked In', alreadyClockedOut: true }, 'No active clock-in session found');
  }

  const updated = await prisma.attendanceLog.update({
    where: { id: active.id },
    data: { clockOut: new Date() },
  });

  return ok(res, updated);
});

export const getAttendanceHistory = asyncHandler(async (req, res) => {
  const [logs, defaultShift, defaultOt] = await Promise.all([
    prisma.attendanceLog.findMany({
      where: { userId: req.user.id },
      include: { location: true },
      orderBy: { clockIn: 'desc' },
    }),
    req.user.organizationId
      ? prisma.shift.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : Promise.resolve(null),
    req.user.organizationId
      ? prisma.overtimePolicy.findFirst({ where: { organizationId: req.user.organizationId, isDefault: true } })
      : Promise.resolve(null),
  ]);

  const activeShift = req.user.employeeProfile?.shift || defaultShift;
  const activeOt = req.user.employeeProfile?.overtimePolicy || defaultOt;
  const shiftWorkingMin = Number(activeShift?.workingHoursMin || 480);
  const minOtMin = Number(activeOt?.minOvertimeMin || 30);

  let totalWorkedMinutes = 0;
  let overtimeLogsCount = 0;
  let presentDaysCount = 0;
  let lateDaysCount = 0;

  const enriched = logs.map((log) => {
    const base = serializeAttendance(log);
    const workedMin = log.clockIn && log.clockOut
      ? Math.max(0, Math.round((new Date(log.clockOut).getTime() - new Date(log.clockIn).getTime()) / 60000))
      : 0;
    const totalHours = Number((workedMin / 60).toFixed(2));
    const overtimeMinutes = workedMin >= shiftWorkingMin + minOtMin ? workedMin - shiftWorkingMin : 0;

    totalWorkedMinutes += workedMin;
    if (overtimeMinutes > 0) overtimeLogsCount += 1;
    if (log.status === 'Present' || log.status === 'Late') presentDaysCount += 1;
    if (log.status === 'Late') lateDaysCount += 1;

    return {
      ...base,
      totalWorkedMin: workedMin,
      totalHours,
      overtimeMinutes,
    };
  });

  return res.json({
    success: true,
    data: enriched,
    summary: {
      presentDays: presentDaysCount,
      lateDays: lateDaysCount,
      totalWorkedHours: Number((totalWorkedMinutes / 60).toFixed(1)),
      overtimeLogs: overtimeLogsCount,
    },
  });
});

// Leaves
export const getLeaves = asyncHandler(async (req, res) => {
  const leaves = await prisma.leaveRequest.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, leaves);
});

export const requestLeave = asyncHandler(async (req, res) => {
  const leave = await prisma.leaveRequest.create({
    data: {
      userId: req.user.id,
      leaveType: req.body.leaveType,
      startDate: new Date(req.body.startDate),
      endDate: new Date(req.body.endDate),
      totalDays: Number(req.body.totalDays) || 1,
      reason: req.body.reason,
      status: 'PENDING',
    },
  });
  return created(res, leave);
});

export const cancelLeave = asyncHandler(async (req, res) => {
  await prisma.leaveRequest.deleteMany({
    where: { id: req.params.id, userId: req.user.id, status: 'PENDING' },
  });
  return ok(res, { cancelled: true });
});

// Documents
export const getDocuments = asyncHandler(async (req, res) => {
  const docs = await prisma.employeeDocument.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, docs);
});

export const uploadDocument = asyncHandler(async (req, res) => {
  const fileUrl = req.file ? `/uploads/${req.file.filename}` : req.body.fileUrl || '';
  const doc = await prisma.employeeDocument.create({
    data: {
      userId: req.user.id,
      name: req.body.name || req.file?.originalname || 'Document',
      category: req.body.category || 'Other',
      size: req.body.size || (req.file ? `${Math.round(req.file.size / 1024)} KB` : null),
      fileUrl,
      uploadedBy: req.user.name,
    },
  });
  return created(res, doc);
});

export const deleteDocument = asyncHandler(async (req, res) => {
  await prisma.employeeDocument.deleteMany({ where: { id: req.params.id, userId: req.user.id } });
  return ok(res, { deleted: true });
});

// Performance Goals & Skills
const isElevatedRole = (role) => ['ADMIN', 'HR', 'MANAGER', 'SUPER_ADMIN'].includes(String(role || '').toUpperCase());

export const getPerformance = asyncHandler(async (req, res) => {
  const managerView = isElevatedRole(req.user.role) && req.user.organizationId;
  const goalWhere = managerView
    ? { user: { organizationId: req.user.organizationId } }
    : { userId: req.user.id };

  const [rawGoals, skills, reviews] = await Promise.all([
    prisma.performanceGoal.findMany({
      where: goalWhere,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            employeeProfile: { select: { id: true, fullName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.employeeSkill.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' } }),
    prisma.performanceReview.findMany({
      where: { employeeId: req.user.employeeProfile?.id || '' },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  const goals = rawGoals.map(({ user, ...g }) => ({
    ...g,
    employeeId: user?.employeeProfile?.id || g.userId,
    assignedTo: user?.employeeProfile?.fullName || user?.name || '',
  }));

  return ok(res, { goals, skills, reviews });
});

export const createGoal = asyncHandler(async (req, res) => {
  let targetUserId = req.user.id;
  const requestedAssignee = req.body.userId || req.body.employeeId || req.body.assigneeId;

  if (isElevatedRole(req.user.role) && requestedAssignee) {
    const profile = await prisma.employeeProfile.findUnique({
      where: { id: String(requestedAssignee) },
      select: { userId: true },
    });
    targetUserId = profile?.userId || String(requestedAssignee);
  }

  const rawDue = req.body.dueDate || req.body.deadline;
  const goal = await prisma.performanceGoal.create({
    data: {
      userId: targetUserId,
      title: req.body.title,
      category: req.body.category || 'Operations',
      priority: req.body.priority || 'Medium',
      progress: Number(req.body.progress) || 0,
      status: req.body.status || 'On Track',
      dueDate: rawDue ? new Date(rawDue) : null,
    },
  });
  return created(res, goal);
});

export const updateGoal = asyncHandler(async (req, res) => {
  const { title, category, priority, progress, status, dueDate, deadline } = req.body;
  const rawDue = dueDate !== undefined ? dueDate : deadline;
  const goal = await prisma.performanceGoal.update({
    where: { id: req.params.id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(category !== undefined ? { category } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(progress !== undefined ? { progress: Number(progress) } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(rawDue !== undefined ? { dueDate: rawDue ? new Date(rawDue) : null } : {}),
    },
  });
  return ok(res, goal);
});

export const deleteGoal = asyncHandler(async (req, res) => {
  const where = isElevatedRole(req.user.role) && req.user.organizationId
    ? { id: req.params.id, user: { organizationId: req.user.organizationId } }
    : { id: req.params.id, userId: req.user.id };
  await prisma.performanceGoal.deleteMany({ where });
  return ok(res, { deleted: true });
});

export const upsertSkill = asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return fail(res, 'Skill name is required', 400);

  const level = Math.max(0, Math.min(100, Number(req.body.level ?? 50)));
  const category = req.body.category || 'General';

  const existing = await prisma.employeeSkill.findFirst({
    where: { userId: req.user.id, name },
  });

  const skill = existing
    ? await prisma.employeeSkill.update({
        where: { id: existing.id },
        data: { level, category },
      })
    : await prisma.employeeSkill.create({
        data: { userId: req.user.id, name, level, category },
      });

  return created(res, skill);
});

export const deleteSkill = asyncHandler(async (req, res) => {
  await prisma.employeeSkill.deleteMany({
    where: { id: req.params.id, userId: req.user.id },
  });
  return ok(res, { deleted: true });
});

// Helpdesk Tickets & Resignations & Reimbursements
export const getTickets = asyncHandler(async (req, res) => {
  const tickets = await prisma.helpDeskTicket.findMany({
    where: { userId: req.user.id },
    include: { messages: { orderBy: { createdAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, tickets);
});

export const createTicket = asyncHandler(async (req, res) => {
  const ticket = await prisma.helpDeskTicket.create({
    data: {
      userId: req.user.id,
      subject: req.body.subject,
      category: req.body.category || 'General',
      priority: req.body.priority || 'Medium',
    },
  });
  return created(res, ticket);
});

export const replyTicket = asyncHandler(async (req, res) => {
  const msg = await prisma.ticketMessage.create({
    data: {
      ticketId: req.params.id,
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      text: req.body.text,
    },
  });
  return created(res, msg);
});

export const submitResignation = asyncHandler(async (req, res) => {
  const item = await prisma.resignation.create({
    data: {
      userId: req.user.id,
      reason: req.body.reason,
      lastWorkingDate: req.body.lastWorkingDate ? new Date(req.body.lastWorkingDate) : null,
    },
  });
  return created(res, item);
});

export const getResignation = asyncHandler(async (req, res) => {
  const item = await prisma.resignation.findFirst({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, item);
});

export const getReimbursements = asyncHandler(async (_req, res) => ok(res, []));

export const createReimbursement = asyncHandler(async (_req, res) => {
  return fail(res, 'Reimbursements module is disabled', 410);
});

export const getLeaveBalance = asyncHandler(async (req, res) => {
  const approvedLeaves = await prisma.leaveRequest.findMany({
    where: { userId: req.user.id, status: 'APPROVED' },
  });
  const used = (type) =>
    approvedLeaves
      .filter((l) => String(l.leaveType).toLowerCase().includes(type))
      .reduce((sum, l) => sum + (Number(l.totalDays) || 0), 0);

  return ok(res, {
    sick: Math.max(0, 6 - used('sick')),
    annual: Math.max(0, 12 - used('annual')),
    casual: Math.max(0, 5 - used('casual')),
    unpaid: used('unpaid'),
  });
});

export const acknowledgePolicy = asyncHandler(async (req, res) => {
  const ack = await prisma.policyAcknowledgement.upsert({
    where: {
      policyId_userId: { policyId: req.params.id, userId: req.user.id },
    },
    update: { acknowledgedAt: new Date() },
    create: { policyId: req.params.id, userId: req.user.id },
  });
  return ok(res, ack);
});

export const getEmployeeBenefits = asyncHandler(async (_req, res) => {
  return ok(res, { availablePlans: [], enrolledPlans: [], claims: [] });
});

export const enrollBenefit = asyncHandler(async (_req, res) => {
  return fail(res, 'Benefits module is disabled', 410);
});

export const getEmployeeTasks = asyncHandler(async (req, res) => {
  const tasks = await prisma.task.findMany({
    where: { assigneeId: req.user.employeeProfile?.id || '' },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, tasks);
});

export const getDocumentsDashboard = asyncHandler(async (req, res) => {
  const docs = await prisma.employeeDocument.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
  });
  const categoriesCount = new Set(docs.map((d) => d.category)).size || 4;
  return ok(res, {
    totalDocuments: docs.length,
    categoriesCount,
    recentUploads: docs.slice(0, 5),
  });
});

export const getDocumentCategories = asyncHandler(async (_req, res) => {
  return ok(res, ['Identification', 'Contract', 'Certification', 'Education', 'Other']);
});

export const downloadDocument = asyncHandler(async (req, res) => {
  const doc = await prisma.employeeDocument.findUnique({
    where: { id: req.params.id },
    include: { user: { select: { organizationId: true } } },
  });
  if (!doc) return fail(res, 'Document not found', 404);

  const isOwner = doc.userId === req.user.id;
  const isSameOrgAdminOrHr =
    ['ADMIN', 'HR'].includes(String(req.user.role).toUpperCase()) &&
    doc.user?.organizationId === req.user.organizationId;

  if (!isOwner && !isSameOrgAdminOrHr) {
    return fail(res, 'You do not have permission to download this document', 403);
  }

  if (doc.fileUrl && doc.fileUrl.startsWith('/uploads/')) {
    const filePath = path.resolve(process.cwd(), env.uploadDir, path.basename(doc.fileUrl));
    if (fs.existsSync(filePath)) {
      return res.download(filePath, doc.name);
    }
  }
  return ok(res, doc);
});

export const requestIncrement = asyncHandler(async (req, res) => {
  const requestedAmount = Number(req.body.requestedAmount ?? req.body.amount ?? 0);
  if (!requestedAmount || requestedAmount <= 0) {
    return fail(res, 'Valid requested amount is required', 400);
  }
  const currentSalary = req.body.currentSalary !== undefined
    ? Number(req.body.currentSalary)
    : Number(req.user.employeeProfile?.baseSalary ?? 0);
  const item = await prisma.incrementRequest.create({
    data: {
      userId: req.user.id,
      currentSalary,
      requestedAmount,
      reason: req.body.reason || null,
      status: 'Pending',
    },
  });
  return created(res, item);
});

export const deleteTicketMessage = asyncHandler(async (req, res) => {
  const { id: ticketId, msgId } = req.params;
  const msg = await prisma.ticketMessage.findUnique({ where: { id: msgId } });
  if (!msg || msg.ticketId !== ticketId) {
    return fail(res, 'Message not found', 404);
  }
  if (msg.senderId && msg.senderId !== req.user.id) {
    return fail(res, 'You can only delete your own messages', 403);
  }
  await prisma.ticketMessage.delete({ where: { id: msgId } });
  return ok(res, { deleted: true });
});

export const aiCopilotChat = asyncHandler(async (req, res) => {
  const message = String(req.body.message || '').trim();
  const q = message.toLowerCase();
  const orgId = req.user.organizationId;
  const role = String(req.user.role || 'EMPLOYEE').toUpperCase();
  const isElevated = ['ADMIN', 'HR', 'MANAGER', 'SUPER_ADMIN'].includes(role);
  const todayStr = new Date().toISOString().split('T')[0];

  if (!message) {
    return ok(res, { reply: 'Please enter a question to query your workspace data.' });
  }

  // 1. Location & Department headcount
  if (q.includes('location') || q.includes('department') || q.includes('headcount') || q.includes('staff') || q.includes('employee')) {
    const [locations, departments, users] = await Promise.all([
      prisma.location.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, radiusMeters: true } }),
      prisma.department.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }),
      prisma.user.findMany({
        where: { organizationId: orgId, isActive: true },
        select: {
          id: true,
          name: true,
          role: true,
          location: { select: { name: true } },
          employeeProfile: { select: { department: { select: { name: true } }, location: { select: { name: true } } } },
        },
      }),
    ]);

    const locCounts = new Map();
    const deptCounts = new Map();
    for (const u of users) {
      const locName = u.employeeProfile?.location?.name || u.location?.name || 'Unassigned';
      const deptName = u.employeeProfile?.department?.name || 'Unassigned';
      locCounts.set(locName, (locCounts.get(locName) || 0) + 1);
      deptCounts.set(deptName, (deptCounts.get(deptName) || 0) + 1);
    }

    const locLines = Array.from(locCounts.entries()).map(([k, v]) => `• ${k}: ${v}`).join('\n');
    const deptLines = Array.from(deptCounts.entries()).map(([k, v]) => `• ${k}: ${v}`).join('\n');

    return ok(res, {
      reply: `Active Users: ${users.length} | Locations: ${locations.length} | Departments: ${departments.length}\n\nBy Location:\n${locLines || '• No records'}\n\nBy Department:\n${deptLines || '• No records'}`,
    });
  }

  // 2. Attendance / Late / Clock-in
  if (q.includes('attendance') || q.includes('late') || q.includes('clock') || q.includes('punch') || q.includes('present')) {
    const where = isElevated ? { user: { organizationId: orgId }, date: todayStr } : { userId: req.user.id };
    const logs = await prisma.attendanceLog.findMany({
      where,
      include: { user: { select: { name: true } }, location: { select: { name: true } } },
      orderBy: { clockIn: 'desc' },
      take: 10,
    });
    const lateList = logs.filter((l) => String(l.status).toLowerCase() === 'late');
    const activeList = logs.filter((l) => !l.clockOut);
    if (isElevated) {
      const names = logs.map((l) => `• ${l.user?.name || 'User'} — ${l.status} (${l.location?.name || 'No Site'})`).join('\n');
      return ok(res, {
        reply: `Today (${todayStr}): ${logs.length} check-ins, ${lateList.length} late, ${activeList.length} currently active.\n\n${names || 'No attendance logs recorded today.'}`,
      });
    }
    const recent = logs.slice(0, 5).map((l) => `• ${l.date}: ${l.status} (${l.geofenceStatus || l.mode})`).join('\n');
    return ok(res, {
      reply: `Your recent attendance (${logs.length} logs):\n${recent || 'No attendance logs found.'}`,
    });
  }

  // 3. Leave / Balance
  if (q.includes('leave') || q.includes('balance')) {
    if (isElevated && q.includes('pending')) {
      const pending = await prisma.leaveRequest.findMany({
        where: { user: { organizationId: orgId }, status: 'PENDING' },
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
      });
      const lines = pending.map((l) => `• ${l.user?.name || 'Employee'}: ${l.leaveType} (${l.totalDays}d)`).join('\n');
      return ok(res, {
        reply: `Pending Leave Requests (${pending.length}):\n${lines || 'No pending leave requests.'}`,
      });
    }
    const leaves = await prisma.leaveRequest.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' } });
    const approved = leaves.filter((l) => l.status === 'APPROVED');
    const used = (t) => approved.filter((l) => String(l.leaveType).toLowerCase().includes(t)).reduce((s, l) => s + (Number(l.totalDays) || 0), 0);
    return ok(res, {
      reply: `Your Leave Balance — Annual: ${Math.max(0, 12 - used('annual'))}d, Sick: ${Math.max(0, 6 - used('sick'))}d, Casual: ${Math.max(0, 5 - used('casual'))}d. Total requests: ${leaves.length}.`,
    });
  }

  // 4. Tasks / Goals / Policies
  if (q.includes('task') || q.includes('goal') || q.includes('kpi')) {
    const [tasks, goals] = await Promise.all([
      prisma.task.findMany({ where: isElevated ? { assignee: { user: { organizationId: orgId } } } : { assigneeId: req.user.employeeProfile?.id || '' }, take: 5, orderBy: { createdAt: 'desc' } }),
      prisma.performanceGoal.findMany({ where: isElevated ? { user: { organizationId: orgId } } : { userId: req.user.id }, take: 5, orderBy: { createdAt: 'desc' } }),
    ]);
    return ok(res, {
      reply: `Open Snapshot — Tasks: ${tasks.length}, Goals: ${goals.length}.\n${tasks.map((t) => `• Task: ${t.title} (${t.status})`).join('\n')}${goals.length ? '\n' + goals.map((g) => `• Goal: ${g.title} (${g.progress}%)`).join('\n') : ''}`,
    });
  }

  // 5. General live org summary fallback
  const [userCount, locCount, deptCount, attToday, pendingLeaves] = await Promise.all([
    prisma.user.count({ where: { organizationId: orgId, isActive: true } }),
    prisma.location.count({ where: { organizationId: orgId } }),
    prisma.department.count({ where: { organizationId: orgId } }),
    prisma.attendanceLog.count({ where: { user: { organizationId: orgId }, date: todayStr } }),
    prisma.leaveRequest.count({ where: { user: { organizationId: orgId }, status: 'PENDING' } }),
  ]);
  return ok(res, {
    reply: `Live Workspace Summary (${todayStr}):\n• Active Users: ${userCount}\n• Locations: ${locCount}\n• Departments: ${deptCount}\n• Today's Check-ins: ${attToday}\n• Pending Leaves: ${pendingLeaves}\n\nAsk about locations, departments, attendance, leaves, or tasks/goals for details.`,
  });
});
