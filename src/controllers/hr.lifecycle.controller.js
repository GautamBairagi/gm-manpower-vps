import { Models } from '../models/index.js';
import { asyncHandler, created, ok } from '../utils/apiResponse.js';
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
