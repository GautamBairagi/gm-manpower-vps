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

export const authorizeRolesOrPerm = (allowedRoles = [], permKey) => {
  const normalized = allowedRoles.map((r) => String(r).toUpperCase());

  return (req, res, next) => {
    const userRole = String(req.user?.role || '').toUpperCase();
    const userPerms = req.user?.customFields?.permissions;
    if (userRole && normalized.includes(userRole)) {
      if (userRole !== 'ADMIN' && permKey && userPerms && userPerms[permKey] === false) {
        return fail(res, 'You do not have permission to perform this action', 403);
      }
      return next();
    }
    if (permKey && userPerms && userPerms[permKey] === true) {
      return next();
    }
    return fail(res, 'You do not have permission to perform this action', 403);
  };
};

export const requireUserPermIfSet = (permKey) => (req, res, next) => {
  const userRole = String(req.user?.role || '').toUpperCase();
  if (userRole === 'ADMIN') return next();
  const userPerms = req.user?.customFields?.permissions;
  if (userPerms && userPerms[permKey] === false) {
    return fail(res, 'You do not have permission to perform this action', 403);
  }
  return next();
};
