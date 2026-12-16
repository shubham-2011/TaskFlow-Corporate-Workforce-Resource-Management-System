import { env } from '../config/env.js';
import { signAccessToken } from './tokens.js';

const production = env.NODE_ENV === 'production';
export const ACCESS_COOKIE = production ? '__Host-tf_access' : 'tf_access';
export const REFRESH_COOKIE = production ? '__Host-tf_refresh' : 'tf_refresh';
export const CSRF_COOKIE = production ? '__Host-tf_csrf' : 'tf_csrf';

const baseOptions = {
  secure: production,
  sameSite: 'lax',
  path: '/',
};

export async function setAuthCookies(res, userId, sessionId, refreshToken) {
  const accessToken = await signAccessToken(userId, sessionId);
  res.cookie(ACCESS_COOKIE, accessToken, {
    ...baseOptions,
    httpOnly: true,
    maxAge: 15 * 60 * 1000,
  });
  res.cookie(REFRESH_COOKIE, refreshToken, {
    ...baseOptions,
    httpOnly: true,
    sameSite: 'strict',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { ...baseOptions, httpOnly: true });
  res.clearCookie(REFRESH_COOKIE, {
    ...baseOptions,
    httpOnly: true,
    sameSite: 'strict',
  });
}
