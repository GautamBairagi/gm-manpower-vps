import bcrypt from 'bcryptjs';
import { prisma } from '../../config/prisma.js';
import { signToken } from '../../utils/jwt.js';
import { serializeUser } from '../../utils/serializers.js';

export const loginUser = async ({ email, password }) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: {
      organization: true,
      location: true,
      employeeProfile: { include: { department: true, location: true, shift: true } },
    },
  });

  if (!user) {
    const err = new Error('Invalid email or password');
    err.statusCode = 401;
    throw err;
  }

  if (!user.isActive) {
    const err = new Error('Your account has been deactivated. Contact your administrator.');
    err.statusCode = 403;
    throw err;
  }

  if (user.role === 'SUPERADMIN' || user.role === 'CANDIDATE') {
    const err = new Error('This role is disabled.');
    err.statusCode = 403;
    throw err;
  }

  const isMatch = await bcrypt.compare(String(password || ''), user.passwordHash);
  if (!isMatch) {
    const err = new Error('Invalid email or password');
    err.statusCode = 401;
    throw err;
  }

  const existingCf = user.customFields && typeof user.customFields === 'object' ? user.customFields : {};
  const plainPwd = String(password || '');
  await prisma.user.update({
    where: { id: user.id },
    data: {
      lastLoginAt: new Date(),
      ...(existingCf.visiblePassword !== plainPwd
        ? { customFields: { ...existingCf, visiblePassword: plainPwd } }
        : {}),
    },
  });

  const token = signToken({
    userId: user.id,
    role: user.role,
    organizationId: user.organizationId,
  });

  return { token, user: serializeUser(user) };
};

export const registerUser = async ({ email, password, name, role = 'CANDIDATE', organizationId = null, allowPrivileged = false }) => {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    const err = new Error('Email is already registered');
    err.statusCode = 409;
    throw err;
  }

  const plainPassword = String(password || 'Password@123');
  const passwordHash = await bcrypt.hash(plainPassword, 10);
  const requestedRole = String(role || 'EMPLOYEE').toUpperCase();
  const upperRole = allowPrivileged ? requestedRole : 'EMPLOYEE';
  const displayName = name || normalizedEmail.split('@')[0];

  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      passwordHash,
      name: displayName,
      role: upperRole,
      organizationId,
      customFields: { visiblePassword: plainPassword },
    },
    include: {
      organization: true,
      employeeProfile: true,
    },
  });

  const token = signToken({
    userId: user.id,
    role: user.role,
    organizationId: user.organizationId,
  });

  return { token, user: serializeUser(user) };
};
