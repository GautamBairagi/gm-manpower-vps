import { prisma } from '../config/prisma.js';

export const recordAuditLog = async ({ organizationId = null, action, module, level = 'INFO', actor = 'System', details = '' }) => {
  try {
    await prisma.auditLog.create({
      data: { organizationId, action, module, level, actor, details },
    });
  } catch (err) {
    console.warn('Audit log write failed:', err.message);
  }
};
