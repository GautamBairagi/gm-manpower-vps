import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';

const getOrgId = (req) => req.user?.organizationId;

// Jobs & Applications
export const getJobs = asyncHandler(async (req, res) => {
  const { page, limit, skip, search } = parsePagination(req.query);
  const { status } = req.query;
  const where = {
    organizationId: getOrgId(req),
    ...(status ? { status: String(status) } : {}),
    ...(search ? { OR: [{ title: { contains: search } }, { department: { contains: search } }, { location: { contains: search } }] } : {}),
  };
  const [jobs, total] = await Promise.all([
    prisma.jobPost.findMany({
      where,
      include: { _count: { select: { applications: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.jobPost.count({ where }),
  ]);
  return ok(res, jobs, { pagination: buildPaginationMeta(total, page, limit) });
});

export const getJobById = asyncHandler(async (req, res) => {
  const job = await prisma.jobPost.findUnique({
    where: { id: req.params.id },
    include: { _count: { select: { applications: true } } },
  });
  if (!job) return fail(res, 'Job post not found', 404);
  return ok(res, job);
});

export const createJob = asyncHandler(async (req, res) => {
  const job = await prisma.jobPost.create({
    data: { ...req.body, organizationId: getOrgId(req) },
  });
  return created(res, job);
});

export const updateJob = asyncHandler(async (req, res) => {
  const job = await prisma.jobPost.update({ where: { id: req.params.id }, data: req.body });
  return ok(res, job);
});

export const deleteJob = asyncHandler(async (req, res) => {
  await prisma.jobPost.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getApplications = asyncHandler(async (req, res) => {
  const apps = await prisma.jobApplication.findMany({
    where: { job: { organizationId: getOrgId(req) } },
    include: { job: true },
    orderBy: { appliedAt: 'desc' },
  });
  return ok(res, apps);
});

export const updateApplicationStatus = asyncHandler(async (req, res) => {
  const app = await prisma.jobApplication.update({
    where: { id: req.params.id },
    data: req.body,
  });
  return ok(res, app);
});

export const deleteApplication = asyncHandler(async (req, res) => {
  await prisma.jobApplication.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

// Leaves & Tickets & Exits & Payroll
export const getAllLeaves = asyncHandler(async (req, res) => {
  const leaves = await prisma.leaveRequest.findMany({
    where: { user: { organizationId: getOrgId(req) } },
    include: { user: { select: { id: true, email: true, name: true, employeeProfile: true } } },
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
      type: 'leave',
    },
  }).catch(() => {});
  return ok(res, leave);
});

export const getAllTickets = asyncHandler(async (req, res) => {
  const tickets = await prisma.helpDeskTicket.findMany({
    where: { user: { organizationId: getOrgId(req) } },
    include: {
      user: { select: { id: true, email: true, name: true, employeeProfile: true } },
      messages: { orderBy: { createdAt: 'asc' } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, tickets);
});

export const replyTicket = asyncHandler(async (req, res) => {
  const msg = await prisma.ticketMessage.create({
    data: {
      ticketId: req.params.id,
      senderId: req.user.id,
      senderName: req.user.name,
      senderRole: req.user.role,
      text: req.body.text,
      attachment: req.body.attachment || null,
    },
  });
  const ticket = await prisma.helpDeskTicket.findUnique({ where: { id: req.params.id }, select: { userId: true, subject: true } });
  if (ticket && ticket.userId !== req.user.id) {
    await prisma.notification.create({
      data: {
        userId: ticket.userId,
        title: 'Help Desk Reply',
        message: `${req.user.name} replied on ticket "${ticket.subject}".`,
        type: 'ticket',
      },
    }).catch(() => {});
  }
  return created(res, msg);
});

export const updateTicketStatus = asyncHandler(async (req, res) => {
  const ticket = await prisma.helpDeskTicket.update({
    where: { id: req.params.id },
    data: { status: req.body.status },
  });
  return ok(res, ticket);
});

const serializeExit = (e) => ({
  ...e,
  employee: {
    fullName: e.user?.employeeProfile?.fullName || e.user?.name || 'Unknown Employee',
    employeeId: e.user?.employeeProfile?.employeeId || 'EMP-000',
    avatarUrl: e.user?.avatar || null,
    department: e.user?.employeeProfile?.department || null,
  },
  submissionDate: e.createdAt,
  lastWorkingDay: e.lastWorkingDate,
});

const exitUserInclude = {
  user: {
    select: {
      id: true,
      email: true,
      name: true,
      avatar: true,
      employeeProfile: {
        include: { department: true },
      },
    },
  },
};

export const getExits = asyncHandler(async (req, res) => {
  const exits = await prisma.resignation.findMany({
    where: { user: { organizationId: getOrgId(req) } },
    include: exitUserInclude,
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, exits.map(serializeExit));
});

export const updateExitStatus = asyncHandler(async (req, res) => {
  const { status, clearanceStatus, lastWorkingDate, lastWorkingDay, finalLastWorkingDay } = req.body;
  const rawLwd = finalLastWorkingDay ?? lastWorkingDay ?? lastWorkingDate;
  const exit = await prisma.resignation.update({
    where: { id: req.params.id },
    data: {
      ...(status !== undefined ? { status } : {}),
      ...(clearanceStatus !== undefined ? { clearanceStatus } : {}),
      ...(rawLwd !== undefined ? { lastWorkingDate: rawLwd ? new Date(rawLwd) : null } : {}),
    },
    include: exitUserInclude,
  });
  return ok(res, serializeExit(exit));
});

export const deleteExit = asyncHandler(async (req, res) => {
  await prisma.resignation.delete({ where: { id: req.params.id } });
  return ok(res, { deleted: true });
});

export const getPayrollSnapshots = asyncHandler(async (req, res) => {
  const snapshots = await prisma.payrollSnapshot.findMany({
    where: { employee: { user: { organizationId: getOrgId(req) } } },
    include: { employee: true },
    orderBy: [{ year: 'desc' }, { month: 'desc' }],
  });
  return ok(res, snapshots);
});
