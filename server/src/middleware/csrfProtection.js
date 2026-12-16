import { env } from '../config/env.js';
import { CSRF_COOKIE } from '../lib/cookies.js';
import { ApiError } from '../lib/ApiError.js';
import { isValidCsrfToken } from '../lib/csrfToken.js';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfProtection(req, res, next) {
  if (safeMethods.has(req.method)) return next();

  const origin = req.get('origin');
  if (origin && origin !== env.APP_ORIGIN) {
    return next(new ApiError(403, 'ORIGIN_NOT_ALLOWED', 'Request origin is not allowed'));
  }

  const cookieToken = req.cookies[CSRF_COOKIE];
  const headerToken = req.get('x-csrf-token');
  if (
    !cookieToken ||
    !headerToken ||
    cookieToken !== headerToken ||
    !isValidCsrfToken(headerToken)
  ) {
    return next(new ApiError(403, 'CSRF_INVALID', 'A valid CSRF token is required'));
  }
  return next();
}
