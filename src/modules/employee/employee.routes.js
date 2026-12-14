import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { upload } from '../../middlewares/upload.middleware.js';
import { validateBody } from '../../middlewares/validate.middleware.js';
import { leaveRequestSchema } from '../../validators/core.validator.js';
import {
  acknowledgePolicy,
  aiCopilotChat,
  analyzeDocument,
  cancelLeave,
  clockIn,
  clockOut,
  createGoal,
  createReimbursement,
  createTicket,
  deleteDocument,
  deleteGoal,
  deleteSkill,
  deleteTicketMessage,
  downloadDocument,
  enrollBenefit,
  getAttendanceHistory,
  getDashboard,
  getDocumentCategories,
  getDocuments,
  getDocumentsDashboard,
  getEmployeeBenefits,
  getEmployeeTasks,
  getLeaveBalance,
  getLeaves,
  getPerformance,
  getProfile,
  getReimbursements,
  getResignation,
  getTickets,
  replyTicket,
  requestIncrement,
  requestLeave,
  requestReview,
  submitResignation,
  updateEmployeeTaskStatus,
  updateGoal,
  updateProfile,
  uploadDocument,
  upsertSkill,
  withdrawResignation,
} from './employee.controller.js';

const router = Router();

router.use(authenticate);

router.get('/dashboard', getDashboard);
router.get('/profile', getProfile);
router.patch('/profile', updateProfile);

router.post('/attendance/clock-in', upload.single('photo'), clockIn);
router.post('/attendance/clock-out', clockOut);
router.get('/attendance/history', getAttendanceHistory);

router.get('/leaves', getLeaves);
router.get('/leaves/balance', getLeaveBalance);
router.post('/leaves', validateBody(leaveRequestSchema), requestLeave);
router.delete('/leaves/:id', cancelLeave);

router.post('/policies/:id/acknowledge', acknowledgePolicy);
router.get('/benefits', getEmployeeBenefits);
router.post('/benefits/:id/enroll', enrollBenefit);
router.get('/tasks', getEmployeeTasks);
router.patch('/tasks/:id', updateEmployeeTaskStatus);

router.get('/documents', getDocuments);
router.get('/documents/dashboard', getDocumentsDashboard);
router.get('/document-categories', getDocumentCategories);
router.get('/documents/:id/download', downloadDocument);
router.post('/documents', upload.single('file'), uploadDocument);
router.delete('/documents/:id', deleteDocument);

router.get('/performance', getPerformance);
router.post('/performance/goals', createGoal);
router.patch('/performance/goals/:id', updateGoal);
router.delete('/performance/goals/:id', deleteGoal);
router.post('/performance/skills', upsertSkill);
router.delete('/performance/skills/:id', deleteSkill);
router.post('/performance/request-review', requestReview);

router.get('/tickets', getTickets);
router.post('/tickets', createTicket);
router.post('/tickets/:id/reply', upload.single('file'), replyTicket);
router.delete('/tickets/:id/messages/:msgId', deleteTicketMessage);

router.post('/increments', requestIncrement);
router.post('/ai/copilot', aiCopilotChat);
router.post('/ai/document-analyze', upload.single('file'), analyzeDocument);

router.get('/resignation', getResignation);
router.post('/resignation', submitResignation);
router.delete('/resignation/:id', withdrawResignation);

router.get('/reimbursements', getReimbursements);
router.post('/reimbursements', createReimbursement);

export default router;
