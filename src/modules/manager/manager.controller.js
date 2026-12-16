import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { serializeAttendance, serializeEmployeeProfile } from '../../utils/serializers.js';

const getOrgId = (req) => req.user?.organizationId;

const getManagerKeys = (req) =>
  [req.user?.employeeProfile?.id, req.user?.id].filter(Boolean).map(String);

const isManagerRole = (req) => String(req.user?.role || '').toUpperCase() === 'MANAGER';

const managerProfileWhere = (req) => {
  if (!isManagerRole(req)) return {};
  const managerKeys = getManagerKeys(req);
  if (managerKeys.length === 0) {
    return { id: '__no_assigned_team__' };
  }
  return { managerId: { in: managerKeys } };
};

const isProfileInManagerScope = (req, profile) => {
  if (!profile) return false;
  const orgId = getOrgId(req);
  if (orgId && profile.user?.organizationId && profile.user.organizationId !== orgId) {
    return false;
  }
  if (!isManagerRole(req)) return true;
  const managerKeys = getManagerKeys(req);
  return Boolean(profile.managerId && managerKeys.includes(String(profile.managerId)));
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

export const getAvailableEmployees = asyncHandler(async (req, res) => {
  const employees = await prisma.employeeProfile.findMany({
    where: {
      managerId: null,
      user: {
        organizationId: getOrgId(req),
        role: 'EMPLOYEE',
        isActive: true,
      },
    },
    include: {
      department: true,
      location: true,
      user: { select: { id: true, name: true, email: true, role: true, isActive: true, avatar: true } },
    },
    orderBy: { fullName: 'asc' },
  });
  return ok(res, employees.map(serializeEmployeeProfile));
});

export const addTeamMember = asyncHandler(async (req, res) => {
  const organizationId = getOrgId(req);
  const rawId = req.body?.id || req.body?.employeeId || req.body?.userId || '';
  const rawEmail = String(req.body?.email || '').trim().toLowerCase();

  let target = null;
  if (rawId) {
    target = await prisma.employeeProfile.findFirst({
      where: {
        OR: [{ id: String(rawId) }, { userId: String(rawId) }],
        user: { organizationId, role: 'EMPLOYEE' },
      },
      include: { user: { select: { id: true, organizationId: true, role: true } } },
    });
  }
  if (!target && rawEmail) {
    target = await prisma.employeeProfile.findFirst({
      where: {
        user: { organizationId, role: 'EMPLOYEE', email: rawEmail },
      },
      include: { user: { select: { id: true, organizationId: true, role: true } } },
    });
  }

  if (!target) {
    return fail(res, 'Employee not found in your organization', 404);
  }

  const managerKeys = getManagerKeys(req);
  if (isManagerRole(req) && target.managerId && !managerKeys.includes(String(target.managerId))) {
    return fail(res, 'This employee is already assigned to another manager', 403);
  }

  const assignedManagerId = req.user?.employeeProfile?.id || req.user?.id || null;
  const updated = await prisma.employeeProfile.update({
    where: { id: target.id },
    data: {
      managerId: assignedManagerId,
      ...(req.body?.role && !target.designation ? { designation: String(req.body.role).trim() } : {}),
      ...(req.body?.joinDate ? { joiningDate: new Date(req.body.joinDate) } : {}),
    },
    include: {
      department: true,
      location: true,
      user: { select: { id: true, name: true, email: true, role: true, isActive: true, avatar: true } },
    },
  });

  return created(res, serializeEmployeeProfile(updated));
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
  const existing = await prisma.leaveRequest.findUnique({
    where: { id: req.params.id },
    include: {
      user: {
        select: {
          organizationId: true,
          employeeProfile: { select: { id: true, managerId: true } },
        },
      },
    },
  });
  if (!existing) {
    return fail(res, 'Leave request not found', 404);
  }
  const profileWithOrg = existing.user?.employeeProfile
    ? { ...existing.user.employeeProfile, user: { organizationId: existing.user.organizationId } }
    : null;
  if (!isProfileInManagerScope(req, profileWithOrg)) {
    return fail(res, 'You can only review leave requests for your assigned team', 403);
  }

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
  const where = isManagerRole(req)
    ? { assignee: { user: { organizationId }, ...profileFilter } }
    : {
        OR: [
          { assignee: { user: { organizationId }, ...profileFilter } },
          { assigneeId: null },
        ],
      };
  const tasks = await prisma.task.findMany({
    where,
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

const resolveAssigneeProfile = async (rawId) => {
  if (!rawId) return null;
  const idStr = String(rawId);
  const byProfile = await prisma.employeeProfile.findUnique({
    where: { id: idStr },
    select: { id: true, managerId: true, user: { select: { organizationId: true } } },
  });
  if (byProfile) return byProfile;
  const byUser = await prisma.employeeProfile.findUnique({
    where: { userId: idStr },
    select: { id: true, managerId: true, user: { select: { organizationId: true } } },
  });
  return byUser || null;
};

export const assignTask = asyncHandler(async (req, res) => {
  const rawAssignee = req.body.assigneeId || req.body.employeeId || req.body.userId;
  const assigneeProfile = await resolveAssigneeProfile(rawAssignee);
  if (isManagerRole(req) && !isProfileInManagerScope(req, assigneeProfile)) {
    return fail(res, 'You can only assign tasks to employees in your team', 403);
  }
  const assigneeId = assigneeProfile?.id || null;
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
  const existing = await prisma.task.findUnique({
    where: { id: req.params.id },
    include: {
      assignee: {
        select: { id: true, managerId: true, user: { select: { organizationId: true } } },
      },
    },
  });
  if (!existing) {
    return fail(res, 'Task not found', 404);
  }
  if (isManagerRole(req) && !isProfileInManagerScope(req, existing.assignee)) {
    return fail(res, 'You can only update tasks for employees in your team', 403);
  }

  const { title, description, priority, status, dueDate } = req.body;
  const rawAssignee = req.body.assigneeId !== undefined ? req.body.assigneeId : req.body.employeeId;
  let resolvedAssignee;
  if (rawAssignee !== undefined) {
    const nextAssigneeProfile = await resolveAssigneeProfile(rawAssignee);
    if (isManagerRole(req) && !isProfileInManagerScope(req, nextAssigneeProfile)) {
      return fail(res, 'You can only reassign tasks to employees in your team', 403);
    }
    resolvedAssignee = nextAssigneeProfile?.id || null;
  }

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
  const existing = await prisma.task.findUnique({
    where: { id: req.params.id },
    include: {
      assignee: {
        select: { id: true, managerId: true, user: { select: { organizationId: true } } },
      },
    },
  });
  if (!existing) {
    return fail(res, 'Task not found', 404);
  }
  if (isManagerRole(req) && !isProfileInManagerScope(req, existing.assignee)) {
    return fail(res, 'You can only delete tasks for employees in your team', 403);
  }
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
  const employee = await resolveAssigneeProfile(targetId);
  if (!employee) {
    return ok(res, null, 'Employee profile not found');
  }
  if (!isProfileInManagerScope(req, employee)) {
    return fail(res, 'You can only create reviews for employees in your team', 403);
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
  const existing = await prisma.performanceReview.findUnique({
    where: { id: req.params.id },
    include: {
      employee: {
        select: { id: true, managerId: true, user: { select: { organizationId: true } } },
      },
    },
  });
  if (!existing) {
    return fail(res, 'Review not found', 404);
  }
  if (!isProfileInManagerScope(req, existing.employee)) {
    return fail(res, 'You can only update reviews for employees in your team', 403);
  }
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
  const existing = await prisma.performanceReview.findUnique({
    where: { id: req.params.id },
    include: {
      employee: {
        select: { id: true, managerId: true, user: { select: { organizationId: true } } },
      },
    },
  });
  if (!existing) {
    return fail(res, 'Review not found', 404);
  }
  if (!isProfileInManagerScope(req, existing.employee)) {
    return fail(res, 'You can only delete reviews for employees in your team', 403);
  }
  await prisma.performanceReview.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});
