import { ApiError } from '../lib/ApiError.js';
import { logApiError } from '../lib/errorLogger.js';

export function notFoundHandler(req, res, next) {
  next(new ApiError(404, 'NOT_FOUND', 'Route was not found'));
}

export async function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error?.code === 11000) {
    return res.status(409).json({
      error: { code: 'ALREADY_EXISTS', message: 'A record with these details already exists' },
    });
  }

  const status = error instanceof ApiError ? error.status : 500;
  const body = {
    error: {
      code: error instanceof ApiError ? error.code : 'INTERNAL_ERROR',
      message: error instanceof ApiError ? error.message : 'An unexpected error occurred',
      requestId: req.id,
    },
  };
  if (error instanceof ApiError && error.details) body.error.details = error.details;

  if (status >= 500 || body.error.code === 'VALIDATION_ERROR') {
    const entry = {
      timestamp: new Date().toISOString(),
      level: status >= 500 ? 'error' : 'warn',
      requestId: req.id,
      method: req.method,
      path: req.path,
      status,
      code: body.error.code,
      message: body.error.message,
      ...(Array.isArray(body.error.details)
        ? {
            details: body.error.details.map((detail) => ({
              path: detail.path,
              code: detail.code,
              message: detail.message,
            })),
          }
        : {}),
      ...(status >= 500 ? { stack: error.stack } : {}),
    };

    try {
      await logApiError(entry);
    } catch (logError) {
      console.error({ requestId: req.id, message: 'Could not write API error log', error: logError });
    }
  }

  if (status === 500) console.error({ requestId: req.id, error });
  return res.status(status).json(body);
}
