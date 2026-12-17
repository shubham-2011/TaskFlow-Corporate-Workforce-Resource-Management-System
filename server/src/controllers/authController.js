import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { AuditEvent } from '../models/AuditEvent.js';
import { BootstrapState } from '../models/BootstrapState.js';
import { Membership } from '../models/Membership.js';
import { MemberInvitation } from '../models/MemberInvitation.js';
import { PasswordResetToken } from '../models/PasswordResetToken.js';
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
import { assertActiveWorkspaceManager } from '../services/membershipPolicy.js';
import {
  addEmailToAvailabilityFilter,
  isEmailAvailable,
} from '../services/emailAvailabilityService.js';
import { assertEmailConfigured, sendPasswordResetEmail } from '../services/emailService.js';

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

export async function checkEmailAvailability(req, res, next) {
  try {
    const available = await isEmailAvailable(req.validatedBody.email);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ data: { available } });
  } catch (error) {
    return next(error);
  }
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

    await addEmailToAvailabilityFilter(email);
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

export async function acceptInvitation(req, res, next) {
  try {
    const { token, password } = req.validatedBody;
    const tokenHash = hashRefreshToken(token);
    const passwordHash = await hashPassword(password);
    let acceptedUser;

    await transaction(async (mongoSession) => {
      const invitation = await MemberInvitation.findOne({
        tokenHash,
        status: 'pending',
        expiresAt: { $gt: new Date() },
      })
        .select('+tokenHash')
        .session(mongoSession);
      if (!invitation) {
        throw new ApiError(400, 'INVITATION_INVALID', 'This invitation is invalid or has expired');
      }

      if (await User.exists({ email: invitation.email }).session(mongoSession)) {
        throw new ApiError(
          409,
          'ACCOUNT_ALREADY_EXISTS',
          'This email already has an account. Ask the workspace admin to add the existing account.',
        );
      }
      await assertActiveWorkspaceManager({
        workspaceId: invitation.workspaceId,
        managerId: invitation.managerId,
        session: mongoSession,
      });

      const [user] = await User.create(
        [{ name: invitation.name, email: invitation.email, passwordHash }],
        { session: mongoSession },
      );
      await Membership.create(
        [
          {
            workspaceId: invitation.workspaceId,
            userId: user._id,
            role: invitation.role,
            managerId: invitation.managerId,
            jobTitle: invitation.jobTitle,
          },
        ],
        { session: mongoSession },
      );

      const consumed = await MemberInvitation.findOneAndUpdate(
        {
          _id: invitation._id,
          tokenHash,
          status: 'pending',
          expiresAt: { $gt: new Date() },
        },
        {
          $set: { status: 'accepted', acceptedAt: new Date(), tokenHash: null },
        },
        { returnDocument: 'after', session: mongoSession },
      );
      if (!consumed) {
        throw new ApiError(409, 'INVITATION_ALREADY_USED', 'This invitation has already been used');
      }

      await AuditEvent.create(
        [
          {
            actorId: user._id,
            workspaceId: invitation.workspaceId,
            action: 'workspace.invitation_accepted',
          },
        ],
        { session: mongoSession },
      );
      acceptedUser = publicUser(user);
    });

    await addEmailToAvailabilityFilter(acceptedUser.email);
    return res.status(201).json({ data: { user: acceptedUser } });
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

export async function updateProfile(req, res, next) {
  try {
    const { name, email, currentPassword } = req.validatedBody;
    const user = await User.findById(req.auth.userId).select('+passwordHash');
    if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw invalidCredentials();
    }

    user.name = name;
    user.email = email;
    await user.save();
    await AuditEvent.create({
      actorId: user._id,
      workspaceId: null,
      action: 'auth.profile_updated',
    });
    await addEmailToAvailabilityFilter(email);
    return res.json({ data: { user: publicUser(user) } });
  } catch (error) {
    return next(error);
  }
}

export async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.validatedBody;
    const user = await User.findById(req.auth.userId).select('+passwordHash');
    if (!user || !(await verifyPassword(user.passwordHash, currentPassword))) {
      throw invalidCredentials();
    }
    user.passwordHash = await hashPassword(newPassword);
    await user.save();
    await Session.updateMany(
      { userId: user._id, _id: { $ne: req.auth.sessionId }, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
    await AuditEvent.create({
      actorId: user._id,
      workspaceId: null,
      action: 'auth.password_changed',
    });
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}

export async function requestPasswordReset(req, res, next) {
  try {
    assertEmailConfigured();
    const email = req.validatedBody.email;
    const user = await User.findOne({ email, disabledAt: null }).select('_id email');
    if (user) {
      const token = randomBytes(32).toString('base64url');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await PasswordResetToken.findOneAndUpdate(
        { userId: user._id },
        { userId: user._id, tokenHash, expiresAt },
        { upsert: true, setDefaultsOnInsert: true },
      );
      const resetUrl = new URL('/reset-password', env.APP_ORIGIN);
      resetUrl.searchParams.set('token', token);
      try {
        await sendPasswordResetEmail(user.email, resetUrl.toString());
      } catch (error) {
        await PasswordResetToken.deleteOne({ userId: user._id, tokenHash });
        console.error({ message: 'Password reset email delivery failed', error });
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(202).json({
      data: { message: 'If an account exists for that email, password reset instructions will be sent.' },
    });
  } catch (error) {
    return next(error);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const { token, password } = req.validatedBody;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await transaction(async (mongoSession) => {
      const resetToken = await PasswordResetToken.findOneAndDelete({
        tokenHash,
        expiresAt: { $gt: new Date() },
      }).session(mongoSession);
      if (!resetToken) {
        throw new ApiError(400, 'RESET_TOKEN_INVALID', 'This password reset link is invalid or expired');
      }
      const user = await User.findOne({ _id: resetToken.userId, disabledAt: null }).session(mongoSession);
      if (!user) {
        throw new ApiError(400, 'RESET_TOKEN_INVALID', 'This password reset link is invalid or expired');
      }
      user.passwordHash = await hashPassword(password);
      await user.save({ session: mongoSession });
      await Session.updateMany(
        { userId: user._id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
        { session: mongoSession },
      );
      await AuditEvent.create(
        [{ actorId: user._id, workspaceId: null, action: 'auth.password_reset' }],
        { session: mongoSession },
      );
      await PasswordResetToken.deleteMany({ userId: user._id }, { session: mongoSession });
    });
    clearAuthCookies(res);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
}
