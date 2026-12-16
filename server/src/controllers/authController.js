import mongoose from 'mongoose';
import { AuditEvent } from '../models/AuditEvent.js';
import { BootstrapState } from '../models/BootstrapState.js';
import { Membership } from '../models/Membership.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { ApiError } from '../lib/ApiError.js';
import {
  CSRF_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  setAuthCookies,
} from '../lib/cookies.js';
import { createCsrfToken, isValidCsrfToken } from '../lib/csrfToken.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { createSession, hashRefreshToken, makeRefreshToken } from '../lib/tokens.js';
import { env } from '../config/env.js';

const csrfCookieOptions = {
  httpOnly: false,
  secure: env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/',
};

function publicUser(user) {
  return { id: user._id.toString(), name: user.name, email: user.email };
}

function invalidCredentials() {
  return new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
}

function parseRefreshToken(value) {
  if (typeof value !== 'string') return null;
  const separator = value.indexOf('.');
  if (separator <= 0 || separator === value.length - 1) return null;
  const sessionId = value.slice(0, separator);
  const secret = value.slice(separator + 1);
  if (!mongoose.isValidObjectId(sessionId) || !secret) return null;
  return { sessionId, secret, tokenHash: hashRefreshToken(secret) };
}

async function transaction(work) {
  const mongoSession = await mongoose.startSession();
  try {
    let result;
    await mongoSession.withTransaction(async () => {
      result = await work(mongoSession);
    });
    return result;
  } finally {
    await mongoSession.endSession();
  }
}

async function writeAudit(mongoSession, actorId, workspaceId, action) {
  await AuditEvent.create([{ actorId, workspaceId, action }], { session: mongoSession });
}

export function getCsrfToken(req, res) {
  let token = req.cookies[CSRF_COOKIE];
  if (!isValidCsrfToken(token)) token = createCsrfToken();
  res.cookie(CSRF_COOKIE, token, csrfCookieOptions);
  return res.json({ data: { csrfToken: token } });
}

export async function register(req, res, next) {
  try {
    const { name, email, password, workspaceName } = req.validatedBody;
    const passwordHash = await hashPassword(password);
    const bootstrapComplete =
      (await Membership.exists({ role: 'super_admin' })) ||
      (await BootstrapState.exists({ _id: 'initial-admin' }));
    let created;

    try {
      created = await transaction(async (mongoSession) => {
        const [user] = await User.create([{ name, email, passwordHash }], {
          session: mongoSession,
        });
        let workspace = null;

        if (!bootstrapComplete) {
          await BootstrapState.create(
            [{ _id: 'initial-admin', userId: user._id }],
            { session: mongoSession },
          );
          [workspace] = await Workspace.create(
            [
              {
                name: workspaceName ?? `${name}'s Workspace`,
                createdBy: user._id,
              },
            ],
            { session: mongoSession },
          );
          await Membership.create(
            [
              {
                workspaceId: workspace._id,
                userId: user._id,
                role: 'super_admin',
              },
            ],
            { session: mongoSession },
          );
        }

        const authSession = await createSession(user._id, mongoSession);
        await writeAudit(
          mongoSession,
          user._id,
          workspace?._id ?? null,
          'auth.registered',
        );
        return { user, workspace, authSession };
      });
    } catch (error) {
      const duplicateBootstrapClaim =
        error?.code === 11000 && error?.keyValue?._id === 'initial-admin';
      if (bootstrapComplete || !duplicateBootstrapClaim) throw error;

      created = await transaction(async (mongoSession) => {
        const [user] = await User.create([{ name, email, passwordHash }], {
          session: mongoSession,
        });
        const authSession = await createSession(user._id, mongoSession);
        await writeAudit(mongoSession, user._id, null, 'auth.registered');
        return { user, workspace: null, authSession };
      });
    }

    await setAuthCookies(
      res,
      created.user._id,
      created.authSession.session._id,
      created.authSession.refreshToken,
    );
    return res.status(201).json({
      data: {
        user: publicUser(created.user),
        workspace: created.workspace
          ? {
              id: created.workspace._id.toString(),
              name: created.workspace.name,
            }
          : null,
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function login(req, res, next) {
  try {
    const { email, password } = req.validatedBody;
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user || user.disabledAt || !(await verifyPassword(user.passwordHash, password))) {
      throw invalidCredentials();
    }

    const created = await transaction(async (mongoSession) => {
      const authSession = await createSession(user._id, mongoSession);
      const membership = await Membership.findOne({ userId: user._id })
        .select('workspaceId')
        .session(mongoSession);
      await writeAudit(
        mongoSession,
        user._id,
        membership?.workspaceId ?? null,
        'auth.login',
      );
      return authSession;
    });

    await setAuthCookies(res, user._id, created.session._id, created.refreshToken);
    return res.json({ data: { user: publicUser(user) } });
  } catch (error) {
    return next(error);
  }
}

export async function refresh(req, res, next) {
  try {
    const incoming = parseRefreshToken(req.cookies[REFRESH_COOKIE]);
    if (!incoming) throw new ApiError(401, 'REFRESH_INVALID', 'Refresh session is invalid');

    let rotated;
    let tokenReuseDetected = false;
    await transaction(async (mongoSession) => {
      const current = await Session.findOne({
        _id: incoming.sessionId,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      })
        .select('+refreshTokenHash +previousRefreshTokenHashes')
        .session(mongoSession);
      if (!current) {
        throw new ApiError(401, 'REFRESH_INVALID', 'Refresh session is invalid or expired');
      }

      if (current.refreshTokenHash !== incoming.tokenHash) {
        if (current.previousRefreshTokenHashes.includes(incoming.tokenHash)) {
          current.revokedAt = new Date();
          await current.save({ session: mongoSession });
          await writeAudit(
            mongoSession,
            current.userId,
            null,
            'auth.refresh_reuse_detected',
          );
          tokenReuseDetected = true;
          return;
        }
        throw new ApiError(401, 'REFRESH_INVALID', 'Refresh session is invalid or expired');
      }

      const next = makeRefreshToken(current._id.toString());
      const updated = await Session.findOneAndUpdate(
        {
          _id: current._id,
          refreshTokenHash: incoming.tokenHash,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        },
        {
          $set: {
            refreshTokenHash: hashRefreshToken(next.secret),
            lastUsedAt: new Date(),
          },
          $push: {
            previousRefreshTokenHashes: {
              $each: [incoming.tokenHash],
              $slice: -5,
            },
          },
        },
        { returnDocument: 'after', session: mongoSession },
      );
      if (!updated) {
        throw new ApiError(401, 'REFRESH_INVALID', 'Refresh session is invalid or expired');
      }
      const user = await User.findOne({ _id: current.userId, disabledAt: null })
        .select('name email')
        .session(mongoSession);
      if (!user) throw new ApiError(401, 'USER_UNAVAILABLE', 'Account is unavailable');
      await writeAudit(mongoSession, user._id, null, 'auth.refresh');
      rotated = { user, session: updated, refreshToken: next.token };
    });

    if (tokenReuseDetected) {
      throw new ApiError(401, 'REFRESH_REUSED', 'Refresh session was revoked');
    }
    await setAuthCookies(res, rotated.user._id, rotated.session._id, rotated.refreshToken);
    return res.json({ data: { user: publicUser(rotated.user) } });
  } catch (error) {
    return next(error);
  }
}

export async function logout(req, res, next) {
  try {
    const incoming = parseRefreshToken(req.cookies[REFRESH_COOKIE]);
    if (incoming) {
      await transaction(async (mongoSession) => {
        const session = await Session.findOne({
          _id: incoming.sessionId,
          revokedAt: null,
        })
          .select('+refreshTokenHash +previousRefreshTokenHashes')
          .session(mongoSession);
        if (
          session &&
          (session.refreshTokenHash === incoming.tokenHash ||
            session.previousRefreshTokenHashes.includes(incoming.tokenHash))
        ) {
          session.revokedAt = new Date();
          await session.save({ session: mongoSession });
          await writeAudit(mongoSession, session.userId, null, 'auth.logout');
        }
      });
    }
    clearAuthCookies(res);
    res.clearCookie(CSRF_COOKIE, csrfCookieOptions);
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

export function currentUser(req, res) {
  return res.json({ data: { user: publicUser(req.user) } });
}
