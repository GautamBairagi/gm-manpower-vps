import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, ok } from '../../utils/apiResponse.js';
import { registerUser } from '../auth/auth.service.js';

export const getPricingPlans = asyncHandler(async (_req, res) => {
  return ok(res, []);
});

export const getAvailableJobs = asyncHandler(async (_req, res) => {
  const jobs = await prisma.jobPost.findMany({
    where: { isActive: true, status: 'Published' },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, jobs);
});

export const registerOrganization = asyncHandler(async (req, res) => {
  const { organizationName, industry, companySize, country, adminName, email, password, plan } = req.body;
  const org = await prisma.organization.create({
    data: {
      name: organizationName || 'New Organization',
      industry,
      companySize,
      country,
      plan: plan || 'Enterprise',
      status: 'ACTIVE',
    },
  });

  const authResult = await registerUser({
    email,
    password: password || 'Password@123',
    name: adminName || 'Admin',
    role: 'ADMIN',
    organizationId: org.id,
    allowPrivileged: true,
  });

  return created(res, { organization: org, ...authResult });
});

export const bookDemo = asyncHandler(async (req, res) => {
  const demo = await prisma.demoRequest.create({
    data: {
      name: req.body.name || 'Guest',
      email: req.body.email,
      company: req.body.company || null,
      phone: req.body.phone || null,
      teamSize: req.body.teamSize || null,
      notes: req.body.notes || null,
      status: 'Scheduled',
    },
  });
  return created(res, demo);
});

export const submitContact = asyncHandler(async (req, res) => {
  const inquiry = await prisma.contactInquiry.create({
    data: {
      name: req.body.name || 'Guest',
      email: req.body.email,
      subject: req.body.subject || null,
      message: req.body.message || '',
      status: 'Received',
    },
  });
  return created(res, inquiry);
});
