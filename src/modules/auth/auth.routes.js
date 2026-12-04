import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.middleware.js';
import { validateBody } from '../../middlewares/validate.middleware.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  setupPasswordSchema,
} from '../../validators/auth.validator.js';
import {
  changePassword,
  forgotPassword,
  getMe,
  getMyPermissions,
  login,
  logout,
  register,
  resetPassword,
  setupPassword,
  validateInvitation,
} from './auth.controller.js';

const router = Router();

router.post('/login', validateBody(loginSchema), login);
router.post('/register', validateBody(registerSchema), register);
router.post('/logout', authenticate, logout);
router.post('/forgot-password', validateBody(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', validateBody(resetPasswordSchema), resetPassword);
router.post('/setup-password', validateBody(setupPasswordSchema), setupPassword);
router.get('/validate-invitation', validateInvitation);

router.get('/me', authenticate, getMe);
router.get('/my-permissions', authenticate, getMyPermissions);
router.post('/change-password', authenticate, validateBody(changePasswordSchema), changePassword);

export default router;
