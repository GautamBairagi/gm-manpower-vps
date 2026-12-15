import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { asyncHandler, created, fail, ok } from '../../utils/apiResponse.js';
import { recordAuditLog } from '../../utils/auditLogger.js';
import { buildRolePermissions, resolveUserPermissions } from '../../utils/permissions.js';
import { serializeUser } from '../../utils/serializers.js';
import { clearAuthCookie, extractCookieToken, setAuthCookie } from '../../utils/authCookie.js';
import { loginUser, registerUser } from './auth.service.js';

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const result = await loginUser({ email, password });
  if (result?.token) setAuthCookie(res, req, result.token);
  return ok(res, result);
});

export const register = asyncHandler(async (req, res) => {
  const { email, password, name, role, organizationId } = req.body;
  const result = await registerUser({ email, password, name, role, organizationId, allowPrivileged: false });
  if (result?.token) setAuthCookie(res, req, result.token);
  return created(res, result);
});

export const logout = asyncHandler(async (req, res) => {
  await recordAuditLog({
    organizationId: req.user?.organizationId || null,
    action: 'USER_LOGOUT',
    module: 'Auth',
    actor: req.user?.name || req.user?.email || 'User',
    details: `User ${req.user?.email} signed out`,
  });
  clearAuthCookie(res, req);
  return ok(res, { loggedOut: true });
});

export const getMe = asyncHandler(async (req, res) => {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (bearerToken && extractCookieToken(req) !== bearerToken) {
    setAuthCookie(res, req, bearerToken);
  }
  return ok(res, serializeUser(req.user));
});

export const getMyPermissions = asyncHandler(async (req, res) => {
  const role = String(req.user.role || 'EMPLOYEE').toUpperCase();
  const permissions = await resolveUserPermissions(req.user);

  return ok(res, {
    isSuperAdmin: false,
    role,
    roleName: role,
    permissions,
    employeePermissions: buildRolePermissions('EMPLOYEE'),
    entitlements: [],
    planName: req.user.organization?.plan || 'Enterprise',
    landingPage: `/${role.toLowerCase()}/dashboard`,
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const isMatch = await bcrypt.compare(currentPassword, req.user.passwordHash);
  if (!isMatch) {
    return fail(res, 'Current password is incorrect', 400);
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  const existingCf = req.user.customFields && typeof req.user.customFields === 'object' ? req.user.customFields : {};
  await prisma.user.update({
    where: { id: req.user.id },
    data: { passwordHash, customFields: { ...existingCf, visiblePassword: String(newPassword).trim() } },
  });

  return ok(res, { updated: true }, { message: 'Password updated successfully.' });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    return ok(res, { sent: true }, { message: 'If that email exists, a reset link has been generated.' });
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash, expiresAt },
  });

  return ok(
    res,
    { sent: true, ...(env.nodeEnv === 'development' ? { resetToken: rawToken } : {}) },
    { message: 'If that email exists, a reset link has been generated.' }
  );
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  const tokenHash = crypto.createHash('sha256').update(String(token)).digest('hex');

  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    return fail(res, 'Invalid or expired reset token', 400);
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  const targetUser = await prisma.user.findUnique({ where: { id: record.userId }, select: { customFields: true } });
  const existingCf = targetUser?.customFields && typeof targetUser.customFields === 'object' ? targetUser.customFields : {};
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash, customFields: { ...existingCf, visiblePassword: String(newPassword).trim() } },
    }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
  ]);

  return ok(res, { reset: true }, { message: 'Password has been reset successfully.' });
});

export const setupPassword = asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    return fail(res, 'Invited user account not found', 404);
  }

  const passwordHash = await bcrypt.hash(req.body.password, 10);
  const existingCf = user.customFields && typeof user.customFields === 'object' ? user.customFields : {};
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash, customFields: { ...existingCf, visiblePassword: String(req.body.password).trim() } },
  });
  return ok(res, { updated: true }, { message: 'Password setup completed.' });
});

export const validateInvitation = asyncHandler(async (req, res) => {
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!email) return fail(res, 'Invitation email is required', 400);

  const user = await prisma.user.findUnique({
    where: { email },
    include: { organization: { select: { name: true } } },
  });
  if (!user) return fail(res, 'Invitation not found', 404);

  return ok(res, {
    email: user.email,
    organizationName: user.organization?.name || 'GW Manpower',
  });
});
