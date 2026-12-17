import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import { Session } from '../models/Session.js';

const jwtSecret = new TextEncoder().encode(env.JWT_SECRET);
const ACCESS_TOKEN_SECONDS = 15 * 60;
const REFRESH_TOKEN_DAYS = 7;

export function hashRefreshToken(tokenSecret) {
  return createHash('sha256').update(tokenSecret).digest('hex');
}

export function makeOpaqueToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashRefreshToken(token) };
}

export function makeRefreshToken(sessionId) {
  const secret = randomBytes(32).toString('base64url');
  return { token: `${sessionId}.${secret}`, secret };
}

export async function createSession(userId, mongoSession) {
  const sessionId = new Session()._id;
  const refresh = makeRefreshToken(sessionId.toString());
  const session = new Session({
    _id: sessionId,
    userId,
    refreshTokenHash: hashRefreshToken(refresh.secret),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000),
  });
  await session.save({ session: mongoSession });
  return { session, refreshToken: refresh.token };
}

export async function signAccessToken(userId, sessionId) {
  return new SignJWT({ sid: sessionId.toString() })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId.toString())
    .setIssuer('taskflow-api')
    .setAudience('taskflow-client')
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_SECONDS}s`)
    .sign(jwtSecret);
}

export async function verifyAccessToken(token) {
  return jwtVerify(token, jwtSecret, {
    issuer: 'taskflow-api',
    audience: 'taskflow-client',
    algorithms: ['HS256'],
  });
}
