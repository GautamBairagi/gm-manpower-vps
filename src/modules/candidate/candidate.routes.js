import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { prisma } from '../../config/prisma.js';
import { asyncHandler, created, ok } from '../../utils/apiResponse.js';

const router = Router();
router.use(authenticate);

router.get('/dashboard', asyncHandler(async (req, res) => {
  const candidateId = req.user.candidateProfile?.id;
  const [applicationCount, upcomingInterviewCount, offerCount] = await Promise.all([
    candidateId ? prisma.jobApplication.count({ where: { candidateId } }) : 0,
    prisma.interview.count({ where: { candidateEmail: req.user.email } }),
    prisma.offerLetter.count({ where: { candidateEmail: req.user.email } }),
  ]);

  return ok(res, {
    applicationCount,
    upcomingInterviewCount,
    offerCount,
    profileCompletion: 85,
  });
}));

router.get('/jobs', asyncHandler(async (_req, res) => {
  const jobs = await prisma.jobPost.findMany({
    where: { isActive: true, status: 'Published' },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, jobs);
}));

router.post('/jobs/:jobId/apply', asyncHandler(async (req, res) => {
  const app = await prisma.jobApplication.create({
    data: {
      jobId: req.params.jobId,
      candidateId: req.user.candidateProfile?.id || null,
      applicantName: req.body.applicantName || req.user.name,
      email: req.body.email || req.user.email,
      phone: req.body.phone || null,
      resumeUrl: req.body.resumeUrl || null,
      status: 'Under Review',
    },
  });
  return created(res, app);
}));

router.get('/applications', asyncHandler(async (req, res) => {
  const apps = await prisma.jobApplication.findMany({
    where: { email: req.user.email },
    include: { job: true },
    orderBy: { appliedAt: 'desc' },
  });
  return ok(res, apps);
}));

router.delete('/applications/:id', asyncHandler(async (req, res) => {
  await prisma.jobApplication.deleteMany({
    where: { id: req.params.id, email: req.user.email },
  });
  return ok(res, { withdrawn: true });
}));

router.get('/interviews', asyncHandler(async (req, res) => {
  const interviews = await prisma.interview.findMany({
    where: { candidateEmail: req.user.email },
    orderBy: { scheduledAt: 'asc' },
  });
  return ok(res, interviews);
}));

router.get('/offers', asyncHandler(async (req, res) => {
  const offers = await prisma.offerLetter.findMany({
    where: { candidateEmail: req.user.email },
    orderBy: { createdAt: 'desc' },
  });
  return ok(res, offers);
}));

router.patch('/offers/:id/respond', asyncHandler(async (req, res) => {
  const offer = await prisma.offerLetter.update({
    where: { id: req.params.id },
    data: { status: req.body.status },
  });
  return ok(res, offer);
}));

export default router;
