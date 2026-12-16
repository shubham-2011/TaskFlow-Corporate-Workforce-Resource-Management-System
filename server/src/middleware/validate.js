import { ApiError } from '../lib/ApiError.js';

export function validateBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return next(
        new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', result.error.issues),
      );
    }
    req.validatedBody = result.data;
    return next();
  };
}

export function validateQuery(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return next(
        new ApiError(400, 'VALIDATION_ERROR', 'Query validation failed', result.error.issues),
      );
    }
    req.validatedQuery = result.data;
    return next();
  };
}
