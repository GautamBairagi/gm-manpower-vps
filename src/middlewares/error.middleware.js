import { env } from '../config/env.js';

export const notFoundHandler = (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
};

export const errorHandler = (err, _req, res, _next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';

  // Sanitize Multer upload errors
  if (err.name === 'MulterError') {
    statusCode = 400;
    message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Uploaded file exceeds the maximum allowed size limit.'
      : 'File upload error.';
  }

  // Sanitize Prisma database errors (never leak DB credentials, schema, or SQL)
  if (err.code === 'P2002') {
    statusCode = 409;
    message = 'A record with this unique value already exists.';
  } else if (err.code === 'P2025') {
    statusCode = 404;
    message = 'Requested record was not found.';
  } else if (err.code && String(err.code).startsWith('P2')) {
    statusCode = 400;
    message = 'Invalid database operation or reference.';
  }

  if (env.nodeEnv === 'development') {
    console.error('[Error]', err.message);
  }

  res.status(statusCode).json({
    success: false,
    message: statusCode === 500 && env.nodeEnv === 'production' ? 'Internal server error' : message,
  });
};
