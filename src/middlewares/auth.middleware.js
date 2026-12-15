import { prisma } from '../config/prisma.js';
import { verifyToken } from '../utils/jwt.js';
import { fail } from '../utils/apiResponse.js';
import { extractCookieToken } from '../utils/authCookie.js';

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const token = bearerToken || extractCookieToken(req);

    if (!token) {
      return fail(res, 'Authentication token required', 401);
    }

    const decoded = verifyToken(token);
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: {
        organization: true,
        location: true,
        employeeProfile: { include: { department: true, location: true, shift: true } },
      },
    });

    if (!user || !user.isActive) {
      return fail(res, 'User account not found or inactive', 401);
    }

    req.user = user;
    next();
  } catch (error) {
    return fail(res, 'Invalid or expired authentication token', 401);
  }
};
