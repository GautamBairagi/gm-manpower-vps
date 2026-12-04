import { Router } from 'express';
import {
  bookDemo,
  getAvailableJobs,
  getPricingPlans,
  registerOrganization,
  submitContact,
} from './public.controller.js';

const router = Router();

router.get('/pricing-plans', getPricingPlans);
router.get('/jobs', getAvailableJobs);
router.post('/register-organization', registerOrganization);
router.post('/book-demo', bookDemo);
router.post('/contact', submitContact);

export default router;
