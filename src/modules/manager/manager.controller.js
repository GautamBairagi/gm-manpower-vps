import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, ok } from '../../utils/apiResponse.js';
import { serializeAttendance, serializeEmployeeProfile } from '../../utils/serializers.js';

const getOrgId = (req) => req.user?.organizationId;

const managerProfileWhere = (req) => {
  const role = String(req.user?.role || '').toUpperCase();
  const myProfileId = req.user?.employeeProfile?.id;
  if (role === 'MANAGER' && myProfileId) {
    return { OR: [{ managerId: myProfileId }, { managerId: null }] };
  }
  return {};
};

const formatLocalDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);

export const getDashboard = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const now = new Date();
  const todayStr = formatLocalDate(now);

  // Build Mon..Sun for This Week and Previous Week
  const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const thisMonday = new Date(now);
  thisMonday.setHours(0, 0, 0, 0);
  thisMonday.setDate(now.getDate() + diffToMon);

  const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const thisWeekDays = dayLabels.map((label, idx) => {
    const d = new Date(thisMonday);
    d.setDate(thisMonday.getDate() + idx);
    return { day: label, dateStr: formatLocalDate(d) };
  });
  const prevWeekDays = dayLabels.map((label, idx) => {
    const d = new Date(thisMonday);
    d.setDate(thisMonday.getDate() - 7 + idx);
    return { day: `Last ${label}`, dateStr: formatLocalDate(d) };
  });
  const allDateStrs = [...thisWeekDays, ...prevWeekDays].map((d) => d.dateStr);

  const profileFilter = managerProfileWhere(req);
  const [teamSize, presentTodayLogs, pendingLeaveApprovals, openTasks, recentLogs] = await Promise.all([
    prisma.employeeProfile.count({ where: { user: { organizationId, role: { not: 'ADMIN' } }, ...profileFilter } }),
    prisma.attendanceLog.findMany({
      where: { user: { organizationId, role: { not: 'ADMIN' }, employeeProfile: { is: { ...profileFilter } } }, date: todayStr },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.leaveRequest.count({ where: { user: { organizationId, role: { not: 'ADMIN' }, ...(Object.keys(profileFilter).length ? { employeeProfile: { is: profileFilter } } : {}) }, status: 'PENDING' } }),
    prisma.task.count({
      where: {
        status: { not: 'Completed' },
        assignee: { user: { organizationId, role: { not: 'ADMIN' } }, ...profileFilter },
      },
    }),
    prisma.attendanceLog.findMany({
      where: { user: { organizationId, role: { not: 'ADMIN' }, employeeProfile: { is: { ...profileFilter } } }, date: { in: allDateStrs } },
      select: { date: true, userId: true },
    }),
  ]);

  const presentToday = presentTodayLogs.length;

  const countByDate = new Map();
  for (const log of recentLogs) {
    if (!countByDate.has(log.date)) countByDate.set(log.date, new Set());
    countByDate.get(log.date).add(log.userId);
  }

  const buildTrend = (days) =>
    days.map(({ day, dateStr }) => ({
      day,
      present: Math.min(teamSize, countByDate.get(dateStr)?.size || 0),
      total: teamSize,
    }));

  return ok(res, {
    metrics: { teamSize, presentToday, pendingLeaveApprovals, openTasks },
    teamAttendanceTrends: buildTrend(thisWeekDays),
    previousAttendanceTrends: buildTrend(prevWeekDays),
  });
});

export const getTeam = asyncHandler(async (req, res) => {
  const profileFilter = managerProfileWhere(req);
  const team = await prisma.employeeProfile.findMany({
    where: { user: { organizationId: getOrgId(req) }, ...profileFilter },
    include: { department: true, location: true, user: { select: { id: true, name: true, email: true, role: true, isActive: true, avatar: true } } },
  });
  return ok(res, team.map(serializeEmployeeProfile));
});

export const getTeamAttendance = asyncHandler(async (req, res) => {
  const profileFilter = managerProfileWhere(req);
  const logs = await prisma.attendanceLog.findMany({
    where: {
      user: {
        organizationId: getOrgId(req),
        role: 'EMPLOYEE',
        ...(Object.keys(profileFilter).length ? { employeeProfile: { is: profileFilter } } : {}),
      },
    },
    include: { user: { select: { id: true, name: true, email: true, avatar: true, employeeProfile: true } }, location: true },
    orderBy: { clockIn: 'desc' },
  });
  return ok(res, logs.map(serializeAttendance));
});

export const getTeamLeaves = asyncHandler(async (req, res) => {
  const profileFilter = managerProfileWhere(req);
  const leaves = await prisma.leaveRequest.findMany({
    where: {
      user: {
        organizationId: getOrgId(req),
        ...(Object.keys(profileFilter).length ? { employeeProfile: { is: profileFilter } } : {}),
      },
    },
    include: { user: { select: { id: true, email: true, name: true, avatar: true, employeeProfile: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, leaves);
});

export const reviewLeave = asyncHandler(async (req, res) => {
  const leave = await prisma.leaveRequest.update({
    where: { id: req.params.id },
    data: { status: req.body.status, reviewerNote: req.body.reviewerNote },
  });
  await prisma.notification.create({
    data: {
      userId: leave.userId,
      title: `Leave ${leave.status}`,
      message: `Your ${leave.leaveType} leave request was marked ${leave.status}.`,
    },
  }).catch(() => {});
  return ok(res, leave);
});

export const getTeamTasks = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const profileFilter = managerProfileWhere(req);
  const tasks = await prisma.task.findMany({
    where: {
      OR: [
        { assignee: { user: { organizationId }, ...profileFilter } },
        { assigneeId: null },
      ],
    },
    include: { assignee: true },
    orderBy: { createdAt: 'desc' },
  });
  const formatted = tasks.map((t) => ({
    ...t,
    employeeId: t.assigneeId || null,
    employee: t.assignee || null,
  }));
  return ok(res, formatted);
});

const resolveAssigneeProfileId = async (rawId) => {
  if (!rawId) return null;
  const idStr = String(rawId);
  const byProfile = await prisma.employeeProfile.findUnique({ where: { id: idStr }, select: { id: true } });
  if (byProfile) return byProfile.id;
  const byUser = await prisma.employeeProfile.findUnique({ where: { userId: idStr }, select: { id: true } });
  return byUser?.id || null;
};

export const assignTask = asyncHandler(async (req, res) => {
  const assigneeId = await resolveAssigneeProfileId(req.body.assigneeId || req.body.employeeId || req.body.userId);
  const task = await prisma.task.create({
    data: {
      title: req.body.title,
      description: req.body.description || '',
      priority: req.body.priority || 'Medium',
      status: req.body.status || 'Pending',
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : null,
      assigneeId,
    },
    include: { assignee: true },
  });
  if (task.assignee?.userId) {
    await prisma.notification.create({
      data: {
        userId: task.assignee.userId,
        title: 'New Task Assigned',
        message: `Task "${task.title}" (${task.priority}) has been assigned to you.`,
      },
    }).catch(() => {});
  }
  return created(res, { ...task, employeeId: task.assigneeId, employee: task.assignee });
});

export const updateTask = asyncHandler(async (req, res) => {
  const { title, description, priority, status, dueDate } = req.body;
  const rawAssignee = req.body.assigneeId !== undefined ? req.body.assigneeId : req.body.employeeId;
  const resolvedAssignee = rawAssignee !== undefined ? await resolveAssigneeProfileId(rawAssignee) : undefined;
  const task = await prisma.task.update({
    where: { id: req.params.id },
    data: {
      ...(title !== undefined ? { title } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(priority !== undefined ? { priority } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(dueDate !== undefined ? { dueDate: dueDate ? new Date(dueDate) : null } : {}),
      ...(resolvedAssignee !== undefined ? { assigneeId: resolvedAssignee } : {}),
    },
    include: { assignee: true },
  });
  return ok(res, { ...task, employeeId: task.assigneeId, employee: task.assignee });
});

export const deleteTask = asyncHandler(async (req, res) => {
  await prisma.task.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getReimbursements = asyncHandler(async (_req, res) => ok(res, []));

export const reviewReimbursement = asyncHandler(async (_req, res) => ok(res, null, 'Reimbursements module is disabled'));

export const getTeamReviews = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const profileFilter = managerProfileWhere(req);
  const reviews = await prisma.performanceReview.findMany({
    where: { employee: { user: { organizationId }, ...profileFilter } },
    include: {
      employee: {
        select: {
          id: true,
          fullName: true,
          designation: true,
          user: { select: { id: true, role: true, avatar: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, reviews);
});

export const createTeamReview = asyncHandler(async (req, res) => {
  const targetId = String(req.body.employeeId || '');
  let employee = await prisma.employeeProfile.findUnique({ where: { id: targetId }, select: { id: true } });
  if (!employee && targetId) {
    employee = await prisma.employeeProfile.findUnique({ where: { userId: targetId }, select: { id: true } });
  }
  if (!employee) {
    return ok(res, null, 'Employee profile not found');
  }
  const review = await prisma.performanceReview.create({
    data: {
      employeeId: employee.id,
      reviewer: req.body.reviewer || req.user.name || 'Manager',
      period: req.body.period || 'Q3 2026',
      rating: String(req.body.rating ?? '0'),
      text: String(req.body.text || ''),
    },
    include: {
      employee: {
        select: {
          id: true,
          fullName: true,
          designation: true,
          user: { select: { id: true, role: true, avatar: true } },
        },
      },
    },
  });
  return created(res, review);
});

export const updateTeamReview = asyncHandler(async (req, res) => {
  const { period, rating, text, reviewer } = req.body;
  const review = await prisma.performanceReview.update({
    where: { id: req.params.id },
    data: {
      ...(period !== undefined ? { period } : {}),
      ...(rating !== undefined ? { rating: String(rating) } : {}),
      ...(text !== undefined ? { text: String(text) } : {}),
      ...(reviewer !== undefined ? { reviewer } : {}),
    },
    include: {
      employee: {
        select: {
          id: true,
          fullName: true,
          designation: true,
          user: { select: { id: true, role: true, avatar: true } },
        },
      },
    },
  });
  return ok(res, review);
});

export const deleteTeamReview = asyncHandler(async (req, res) => {
  await prisma.performanceReview.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});
