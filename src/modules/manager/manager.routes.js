import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { authorizeRoles, requireUserPermIfSet } from '../../middlewares/role.middleware.js';
import {
  addTeamMember,
  assignTask,
  createTeamReview,
  deleteTask,
  deleteTeamReview,
  getAvailableEmployees,
  getDashboard,
  getReimbursements,
  getTeam,
  getTeamAttendance,
  getTeamLeaves,
  getTeamReviews,
  getTeamTasks,
  reviewLeave,
  reviewReimbursement,
  updateTask,
  updateTeamReview,
} from './manager.controller.js';

const router = Router();

router.use(authenticate, authorizeRoles('MANAGER', 'HR', 'ADMIN'));

router.get('/dashboard', getDashboard);
router.get('/team', getTeam);
router.post('/team', addTeamMember);
router.get('/available-employees', getAvailableEmployees);
router.get('/attendance', getTeamAttendance);
router.get('/leaves', getTeamLeaves);
router.patch('/leaves/:id/review', requireUserPermIfSet('leaveApproval'), reviewLeave);

router.get('/tasks', getTeamTasks);
router.post('/tasks', assignTask);
router.patch('/tasks/:id', updateTask);
router.delete('/tasks/:id', deleteTask);

router.get('/reimbursements', getReimbursements);
router.patch('/reimbursements/:id/review', reviewReimbursement);

router.get('/reviews', getTeamReviews);
router.post('/reviews', createTeamReview);
router.patch('/reviews/:id', updateTeamReview);
router.delete('/reviews/:id', deleteTeamReview);

export default router;
