import { fail } from '../utils/apiResponse.js';

export const authorizeRoles = (...allowedRoles) => {
  const normalized = allowedRoles.map((r) => String(r).toUpperCase());

  return (req, res, next) => {
    const userRole = String(req.user?.role || '').toUpperCase();
    if (!userRole || !normalized.includes(userRole)) {
      return fail(res, 'You do not have permission to perform this action', 403);
    }
    next();
  };
};
