import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

function signature(nonce) {
  return createHmac('sha256', env.CSRF_SECRET).update(nonce).digest('base64url');
}

export function createCsrfToken() {
  const nonce = randomBytes(32).toString('base64url');
  return `${nonce}.${signature(nonce)}`;
}

export function isValidCsrfToken(token) {
  if (typeof token !== 'string') return false;
  const [nonce, suppliedSignature, extra] = token.split('.');
  if (!nonce || !suppliedSignature || extra !== undefined) return false;

  const expected = Buffer.from(signature(nonce));
  const supplied = Buffer.from(suppliedSignature);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
