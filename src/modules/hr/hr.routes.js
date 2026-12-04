import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles } from '../../middlewares/role.middleware.js';
import {
  createJob,
  deleteApplication,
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
  createOffer,
  createOnboarding,
  deleteInterview,
  deleteOffer,
  deleteOnboarding,
  finalizePayroll,
  getIncrementRequests,
  getInterviews,
  getOffers,
  getOnboarding,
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
router.patch('/leaves/:id/review', hrManagerAdmin, reviewLeave);

router.get('/tickets', hrAndAdmin, getAllTickets);
router.post('/tickets/:id/reply', hrAndAdmin, replyTicket);
router.patch('/tickets/:id/status', hrAndAdmin, updateTicketStatus);

router.get('/exits', hrManagerAdmin, getExits);
router.patch('/exits/:id', hrManagerAdmin, updateExitStatus);

router.get('/onboarding', hrAndAdmin, getOnboarding);
router.post('/onboarding', hrAndAdmin, createOnboarding);
router.patch('/onboarding/:id', hrAndAdmin, updateOnboarding);
router.delete('/onboarding/:id', hrAndAdmin, deleteOnboarding);

router.get('/increments', hrManagerAdmin, getIncrementRequests);
router.patch('/increments/:id/review', hrManagerAdmin, reviewIncrementRequest);

export default router;
