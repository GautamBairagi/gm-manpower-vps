export const ok = (res, data = null, extra = {}, statusCode = 200) => {
  return res.status(statusCode).json({
    success: true,
    data,
    ...extra,
  });
};

export const created = (res, data = null, extra = {}) => {
  return ok(res, data, extra, 201);
};

export const fail = (res, message = 'Request failed', statusCode = 400, details = null) => {
  return res.status(statusCode).json({
    success: false,
    message,
    ...(details ? { details } : {}),
  });
};

export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};
