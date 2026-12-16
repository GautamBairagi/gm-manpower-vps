import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../../config/prisma.js';
import { env } from '../../config/env.js';
import { verifyToken } from '../../utils/jwt.js';
import { extractCookieToken } from '../../utils/authCookie.js';
import { resolveSafeLocalPath } from '../../utils/localStorage.js';
import { fail } from '../../utils/apiResponse.js';

const ATTACHMENT_ONLY_EXT = new Set(['.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs', '.cjs']);

async function resolveRequestUser(req) {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearerToken || extractCookieToken(req);
  if (!token) return null;

  try {
    const decoded = verifyToken(token);
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { id: true, role: true, isActive: true, organizationId: true },
    });
    if (!user || !user.isActive) return null;
    return user;
  } catch {
    return null;
  }
}

function isUploadedByUser(relUrl, userId) {
  const filename = String(relUrl || '').split('/').pop() || '';
  const shortUserId = String(userId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12);
  if (shortUserId && filename.startsWith(`u_${shortUserId}_`)) {
    return true;
  }
  const legacyShortId = String(userId || '').slice(0, 8);
  return Boolean(legacyShortId && filename.startsWith(`att_${legacyShortId}_`));
}

async function isAuthorizedForFile(user, relUrl) {
  const role = String(user.role || '').toUpperCase();
  const isAdminOrHr = role === 'ADMIN' || role === 'HR';
  const isStaffElevated = isAdminOrHr || role === 'MANAGER';
  const segments = relUrl.slice('/uploads/'.length).split('/');
  const folder = segments[0] || '';

  if (folder === 'documents') {
    const doc = await prisma.employeeDocument.findFirst({
      where: { fileUrl: relUrl },
      include: { user: { select: { organizationId: true } } },
    });
    if (!doc) return isAdminOrHr || isUploadedByUser(relUrl, user.id);
    if (doc.userId === user.id) return true;
    return isAdminOrHr && doc.user?.organizationId === user.organizationId;
  }

  if (folder === 'leaves') {
    const leave = await prisma.leaveRequest.findFirst({
      where: { attachment: relUrl },
      include: { user: { select: { organizationId: true } } },
    });
    if (!leave) return isStaffElevated || isUploadedByUser(relUrl, user.id);
    if (leave.userId === user.id) return true;
    return isStaffElevated && leave.user?.organizationId === user.organizationId;
  }

  if (folder === 'tickets') {
    const msg = await prisma.ticketMessage.findFirst({
      where: { attachment: relUrl },
      include: { ticket: { include: { user: { select: { organizationId: true } } } } },
    });
    if (!msg) return isAdminOrHr || isUploadedByUser(relUrl, user.id);
    if (msg.ticket?.userId === user.id) return true;
    return isAdminOrHr && msg.ticket?.user?.organizationId === user.organizationId;
  }

  if (folder === 'attendance') {
    if (isStaffElevated) {
      const log = await prisma.attendanceLog.findFirst({
        where: { photoProof: relUrl },
        include: { user: { select: { organizationId: true } } },
      });
      if (!log) return true;
      return log.user?.organizationId === user.organizationId;
    }
    const log = await prisma.attendanceLog.findFirst({
      where: { photoProof: relUrl },
      select: { userId: true },
    });
    if (log) return log.userId === user.id;
    return isUploadedByUser(relUrl, user.id);
  }

  if (folder === 'avatars') {
    const owner = await prisma.user.findFirst({
      where: { avatar: relUrl },
      select: { id: true, organizationId: true },
    });
    if (!owner) return true;
    return owner.id === user.id || owner.organizationId === user.organizationId;
  }

  if (folder === 'policies') {
    const policy = await prisma.policy.findFirst({
      where: { summary: { contains: relUrl } },
      select: { organizationId: true },
    });
    if (!policy) return true;
    return policy.organizationId === user.organizationId;
  }

  // Legacy root /uploads/<filename> files: check ownership or same-org admin/HR/manager
  const [doc, msg, leave, att, avatarOwner] = await Promise.all([
    prisma.employeeDocument.findFirst({
      where: { fileUrl: relUrl },
      include: { user: { select: { organizationId: true } } },
    }),
    prisma.ticketMessage.findFirst({
      where: { attachment: relUrl },
      include: { ticket: { include: { user: { select: { organizationId: true } } } } },
    }),
    prisma.leaveRequest.findFirst({
      where: { attachment: relUrl },
      include: { user: { select: { organizationId: true } } },
    }),
    prisma.attendanceLog.findFirst({
      where: { photoProof: relUrl },
      include: { user: { select: { organizationId: true } } },
    }),
    prisma.user.findFirst({
      where: { avatar: relUrl },
      select: { id: true, organizationId: true },
    }),
  ]);

  if (doc) return doc.userId === user.id || (isAdminOrHr && doc.user?.organizationId === user.organizationId);
  if (msg) return msg.ticket?.userId === user.id || (isAdminOrHr && msg.ticket?.user?.organizationId === user.organizationId);
  if (leave) return leave.userId === user.id || (isStaffElevated && leave.user?.organizationId === user.organizationId);
  if (att) return att.userId === user.id || (isStaffElevated && att.user?.organizationId === user.organizationId);
  if (avatarOwner) return avatarOwner.id === user.id || avatarOwner.organizationId === user.organizationId;
  return isAdminOrHr || isUploadedByUser(relUrl, user.id);
}

export async function serveProtectedUpload(req, res) {
  const subPath = String(req.path || '').replace(/^\/+/, '');
  if (!subPath) {
    return fail(res, 'File path required', 400);
  }

  const relUrl = `/uploads/${subPath}`;
  const resolved = resolveSafeLocalPath(relUrl);
  if (!resolved) {
    return fail(res, 'Access denied', 403);
  }

  const canonicalUrl = `/uploads/${resolved.relativePath}`;
  const topFolder = resolved.relativePath.split('/')[0];

  // Organization logos are displayed on login/public org branding
  if (topFolder !== 'logos') {
    const user = await resolveRequestUser(req);
    if (!user) {
      return fail(res, 'Authentication required to access uploaded files', 401);
    }
    const allowed = await isAuthorizedForFile(user, canonicalUrl);
    if (!allowed) {
      return fail(res, 'You do not have permission to access this file', 403);
    }
  }

  let stat;
  try {
    stat = await fs.promises.stat(resolved.filePath);
  } catch {
    return fail(res, 'File not found', 404);
  }
  if (!stat.isFile()) {
    return fail(res, 'File not found', 404);
  }

  const ext = path.extname(resolved.filePath).toLowerCase();
  const allowedFrameAncestors = ["'self'", ...env.frontendOrigins].join(' ');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', `frame-ancestors ${allowedFrameAncestors}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (ATTACHMENT_ONLY_EXT.has(ext)) {
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(resolved.filePath)}"`);
  }

  return res.sendFile(resolved.filePath);
}
