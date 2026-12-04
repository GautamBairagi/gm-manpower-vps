import { fail } from '../utils/apiResponse.js';

export const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    return fail(
      res,
      'Validation failed',
      400,
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    );
  }
  req.body = result.data;
  next();
};
