import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { buildPaginationMeta, parsePagination } from '../../utils/pagination.js';
import { uploadFileToCloud } from '../../utils/cloudStorage.js';

const getOrgId = (req) => req.user?.organizationId;

// Jobs & Applications
export const getJobs = asyncHandler(async (_req, res) => ok(res, []));

export const getJobById = asyncHandler(async (_req, res) => fail(res, 'Jobs module is disabled', 410));

export const createJob = asyncHandler(async (_req, res) => fail(res, 'Jobs module is disabled', 410));

export const updateJob = asyncHandler(async (_req, res) => fail(res, 'Jobs module is disabled', 410));

export const deleteJob = asyncHandler(async (_req, res) => fail(res, 'Jobs module is disabled', 410));

export const getApplications = asyncHandler(async (_req, res) => ok(res, []));

export const updateApplicationStatus = asyncHandler(async (_req, res) => fail(res, 'Recruitment module is disabled', 410));

export const deleteApplication = asyncHandler(async (_req, res) => fail(res, 'Recruitment module is disabled', 410));

// Leaves & Tickets & Exits & Payroll
export const getAllLeaves = asyncHandler(async (req, res) => {
  const leaves = await prisma.leaveRequest.findMany({
    where: { user: { organizationId: getOrgId(req) } },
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

export const getAllTickets = asyncHandler(async (req, res) => {
  const tickets = await prisma.helpDeskTicket.findMany({
    where: { user: { organizationId: getOrgId(req) } },
    include: {
      user: { select: { id: true, email: true, name: true, role: true, avatar: true, employeeProfile: { include: { department: true } } } },
      messages: {
        include: {
          sender: { select: { id: true, name: true, email: true, role: true, avatar: true, employeeProfile: { select: { fullName: true } } } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });
  return ok(res, tickets);
});

export const replyTicket = asyncHandler(async (req, res) => {
  const senderName = req.user.employeeProfile?.fullName || req.user.name || req.user.email || 'HR';
  const uploadedAttachment = req.file ? await uploadFileToCloud(req.file, 'tickets') : null;
  const msg = await prisma.ticketMessage.create({
    data: {
      ticketId: req.params.id,
      senderId: req.user.id,
      senderName,
      senderRole: req.user.role,
      text: req.body?.text || (uploadedAttachment ? 'Sent an attachment' : ''),
      attachment: uploadedAttachment || req.body?.attachment || req.body?.attachmentUrl || null,
    },
  });
  await prisma.helpDeskTicket.update({
    where: { id: req.params.id },
    data: { updatedAt: new Date() },
  }).catch(() => {});
  const ticket = await prisma.helpDeskTicket.findUnique({ where: { id: req.params.id }, select: { userId: true, subject: true } });
  if (ticket && ticket.userId !== req.user.id) {
    await prisma.notification.create({
      data: {
        userId: ticket.userId,
        title: 'Help Desk Reply',
        message: `${senderName} replied on ticket "${ticket.subject}".`,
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

export const getPayrollSnapshots = asyncHandler(async (_req, res) => ok(res, []));
