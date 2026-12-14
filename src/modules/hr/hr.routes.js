import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles, requireUserPermIfSet } from '../../middlewares/role.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import {
  createJob,
  deleteApplication,
  deleteExit,
  deleteJob,
  getAllLeaves,
  getAllTickets,
  getApplications,
  getExits,
  getJobById,
  getJobs,
  getPayrollSnapshots,
  replyTicket,
  reviewLeave,
  updateApplicationStatus,
  updateExitStatus,
  updateJob,
  updateTicketStatus,
} from './hr.controller.js';
import {
  confirmProbation,
  createOffer,
  createOnboarding,
  deleteInterview,
  deleteOffer,
  deleteOnboarding,
  extendProbation,
  finalizePayroll,
  getIncrementRequests,
  getInterviews,
  getOffers,
  getOnboarding,
  promoteOnboarding,
  remindOnboardingManager,
  reviewIncrementRequest,
  runPayrollBatch,
  scheduleInterview,
  updateInterview,
  updateOffer,
  updateOnboarding,
} from '../../controllers/hr.lifecycle.controller.js';

const router = Router();

router.use(authenticate);

const hrAndAdmin = authorizeRoles('HR', 'ADMIN');
const hrManagerAdmin = authorizeRoles('HR', 'MANAGER', 'ADMIN');

router.get('/leaves', hrManagerAdmin, getAllLeaves);
router.patch('/leaves/:id/review', hrManagerAdmin, requireUserPermIfSet('leaveApproval'), reviewLeave);

router.get('/tickets', hrAndAdmin, getAllTickets);
router.post('/tickets/:id/reply', hrAndAdmin, upload.single('file'), replyTicket);
router.patch('/tickets/:id/status', hrAndAdmin, updateTicketStatus);

router.get('/exits', hrManagerAdmin, getExits);
router.patch('/exits/:id', hrManagerAdmin, updateExitStatus);
router.delete('/exits/:id', hrAndAdmin, deleteExit);

router.get('/onboarding', hrAndAdmin, getOnboarding);
router.post('/onboarding', hrAndAdmin, createOnboarding);
router.patch('/onboarding/:id', hrAndAdmin, updateOnboarding);
router.post('/onboarding/:id/promote', hrManagerAdmin, promoteOnboarding);
router.post('/onboarding/:id/remind-manager', hrAndAdmin, remindOnboardingManager);
router.delete('/onboarding/:id', hrAndAdmin, deleteOnboarding);

router.post('/employees/:id/confirm-probation', hrAndAdmin, confirmProbation);
router.post('/employees/:id/extend-probation', hrAndAdmin, extendProbation);

router.get('/increments', hrManagerAdmin, getIncrementRequests);
router.patch('/increments/:id/review', hrManagerAdmin, reviewIncrementRequest);

export default router;
