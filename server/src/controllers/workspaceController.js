import mongoose from 'mongoose';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { MemberInvitation } from '../models/MemberInvitation.js';
import { User } from '../models/User.js';
import { ApiError } from '../lib/ApiError.js';
import { env } from '../config/env.js';
import { makeOpaqueToken } from '../lib/tokens.js';
import { assertActiveWorkspaceManager, assertNoReportingCycle } from '../services/membershipPolicy.js';
import { addEmailToAvailabilityFilter } from '../services/emailAvailabilityService.js';

const INVITATION_VALIDITY_DAYS = 7;

function makeInvitationUrl(token) {
  const url = new URL('/accept-invitation', env.APP_ORIGIN);
  url.searchParams.set('token', token);
  return url.toString();
}

export async function listWorkspaces(req, res, next) {
  try {
    const memberships = await Membership.find({ userId: req.auth.userId })
      .populate('workspaceId', 'name createdAt')
      .lean();
    const data = memberships
      .filter((membership) => membership.workspaceId)
      .map((membership) => ({
        id: membership.workspaceId._id.toString(),
        name: membership.workspaceId.name,
        role: membership.role ?? null,
      }));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function listMembers(req, res, next) {
  try {
    const memberships = await Membership.find({ workspaceId: req.params.workspaceId })
      .populate('userId', 'name email disabledAt')
      .lean();
    const data = memberships
      .filter((membership) => membership.userId)
      .map((membership) => ({
        user: {
          id: membership.userId._id.toString(),
          name: membership.userId.name,
          email: membership.userId.email,
          active: !membership.userId.disabledAt,
        },
        role: membership.role,
        managerId: membership.managerId?.toString() ?? null,
        jobTitle: membership.jobTitle ?? '',
        joinedAt: membership.joinedAt,
      }));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function searchMemberCandidates(req, res, next) {
  try {
    const search = new RegExp(escapeRegex(req.validatedQuery.search), 'i');
    const candidates = await User.aggregate([
      { $match: { disabledAt: null, $or: [{ name: search }, { email: search }] } },
      {
        $lookup: {
          from: Membership.collection.name,
          localField: '_id',
          foreignField: 'userId',
          as: 'memberships',
        },
      },
      { $match: { memberships: { $size: 0 } } },
      { $project: { name: 1, email: 1 } },
      { $sort: { name: 1, _id: 1 } },
      { $limit: 20 },
    ]);
    return res.json({
      data: candidates.map((user) => ({
        id: user._id.toString(),
        name: user.name,
        email: user.email,
      })),
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateMemberDetails(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.userId)) {
    return next(new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found'));
  }

  const session = await mongoose.startSession();
  try {
    let updatedMembership;
    await session.withTransaction(async () => {
      const membership = await Membership.findOne({
        workspaceId: req.params.workspaceId,
        userId: req.params.userId,
      }).session(session);
      if (!membership) {
        throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member was not found');
      }

      if (req.membership.role === 'manager') {
        if (
          membership.role !== 'employee'
          || !membership.managerId?.equals(req.auth.userId)
          || Object.hasOwn(req.validatedBody, 'role')
        ) {
          throw new ApiError(403, 'FORBIDDEN', 'Managers can only edit hierarchy details for their direct employee reports');
        }
      }

      const { managerId, jobTitle, role } = req.validatedBody;
      const isUpdatingManager = Object.hasOwn(req.validatedBody, 'managerId');
      const isUpdatingRole = Object.hasOwn(req.validatedBody, 'role');
      if (isUpdatingManager && membership.role === 'super_admin' && managerId) {
        throw new ApiError(400, 'INVALID_MANAGER', 'A super admin is a top-level workspace administrator');
      }
      if (isUpdatingRole && membership.role === 'super_admin') {
        throw new ApiError(409, 'SUPER_ADMIN_ROLE_PROTECTED', 'A super admin role cannot be changed here');
      }
      if (
        isUpdatingRole &&
        !['super_admin', 'owner', 'manager'].includes(role) &&
        await Membership.exists({
          workspaceId: req.params.workspaceId,
          managerId: membership.userId,
        }).session(session)
      ) {
        throw new ApiError(
          409,
          'MEMBER_HAS_REPORTS',
          "Reassign this member's direct reports before changing them to a non-manager role",
        );
      }
      if (isUpdatingManager && managerId) {
        await assertActiveWorkspaceManager({
          workspaceId: req.params.workspaceId,
          managerId,
          session,
        });
        await assertNoReportingCycle({
          workspaceId: req.params.workspaceId,
          userId: membership.userId,
          managerId,
          session,
        });
      }

      if (isUpdatingManager) membership.managerId = managerId ?? null;
      if (jobTitle !== undefined) membership.jobTitle = jobTitle;
      if (role !== undefined) membership.role = role;
      await membership.save({ session });
      await AuditEvent.create(
        [
          {
            actorId: req.auth.userId,
            workspaceId: req.params.workspaceId,
            action: isUpdatingRole ? 'workspace.member_role_changed' : 'workspace.member_updated',
          },
        ],
        { session },
      );
      updatedMembership = membership;
    });

    return res.json({
      data: {
        workspaceId: updatedMembership.workspaceId.toString(),
        userId: updatedMembership.userId.toString(),
        role: updatedMembership.role,
        managerId: updatedMembership.managerId?.toString() ?? null,
        jobTitle: updatedMembership.jobTitle ?? '',
      },
    });
  } catch (error) {
    return next(error);
  } finally {
    await session.endSession();
  }
}

export async function addMember(req, res, next) {
  const mongoSession = await mongoose.startSession();
  try {
    let result;
    let invitedEmail;
    await mongoSession.withTransaction(async () => {
      const { name, email, jobTitle } = req.validatedBody;
      const role = req.membership.role === 'manager' ? 'employee' : req.validatedBody.role;
      const managerId = req.membership.role === 'manager'
        ? req.auth.userId
        : req.validatedBody.managerId;
      const user = await User.findOne({ email, disabledAt: null })
        .select('_id name email')
        .session(mongoSession);
      if (user && managerId) {
        if (String(managerId) === String(user._id)) {
          throw new ApiError(400, 'INVALID_MANAGER', 'A member cannot report to themselves');
        }
      }

      await assertActiveWorkspaceManager({
        workspaceId: req.params.workspaceId,
        managerId,
        session: mongoSession,
      });

      if (user) {
        await assertNoReportingCycle({
          workspaceId: req.params.workspaceId,
          userId: user._id,
          managerId,
          session: mongoSession,
        });
        if (await Membership.exists({ workspaceId: req.params.workspaceId, userId: user._id }).session(mongoSession)) {
          throw new ApiError(409, 'MEMBER_ALREADY_EXISTS', 'This account is already a workspace member');
        }
        const [membership] = await Membership.create(
          [
            {
              workspaceId: req.params.workspaceId,
              userId: user._id,
              role,
              managerId: managerId ?? null,
              jobTitle,
            },
          ],
          { session: mongoSession },
        );
        await MemberInvitation.updateOne(
          {
            workspaceId: req.params.workspaceId,
            email,
            status: 'pending',
          },
          { $set: { status: 'revoked', tokenHash: null } },
          { session: mongoSession },
        );
        await AuditEvent.create(
          [{ actorId: req.auth.userId, workspaceId: req.params.workspaceId, action: 'workspace.member_added' }],
          { session: mongoSession },
        );
        result = { membership, user };
        return;
      }

      if (await User.exists({ email }).session(mongoSession)) {
        throw new ApiError(409, 'ACCOUNT_DISABLED', 'This account is disabled and cannot be invited');
      }
      if (!name) {
        throw new ApiError(400, 'MEMBER_NAME_REQUIRED', 'A name is required when inviting a new account');
      }

      const { token, tokenHash } = makeOpaqueToken();
      const expiresAt = new Date(Date.now() + INVITATION_VALIDITY_DAYS * 24 * 60 * 60 * 1000);
      let invitation = await MemberInvitation.findOne({
        workspaceId: req.params.workspaceId,
        email,
        status: 'pending',
      }).session(mongoSession);
      if (invitation) {
        invitation.name = name;
        invitation.role = role;
        invitation.managerId = managerId ?? null;
        invitation.jobTitle = jobTitle;
        invitation.createdBy = req.auth.userId;
        invitation.tokenHash = tokenHash;
        invitation.expiresAt = expiresAt;
        await invitation.save({ session: mongoSession });
      } else {
        [invitation] = await MemberInvitation.create(
          [
            {
              workspaceId: req.params.workspaceId,
              name,
              email,
              role,
              managerId: managerId ?? null,
              jobTitle,
              createdBy: req.auth.userId,
              tokenHash,
              expiresAt,
            },
          ],
          { session: mongoSession },
        );
      }
      await AuditEvent.create(
        [{ actorId: req.auth.userId, workspaceId: req.params.workspaceId, action: 'workspace.invitation_created' }],
        { session: mongoSession },
      );
      result = { invitationUrl: makeInvitationUrl(token), expiresAt };
      invitedEmail = email;
    });
    if (result.invitationUrl) {
      await addEmailToAvailabilityFilter(invitedEmail);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(201).json({ data: result });
    }
    return res.status(201).json({
      data: {
        user: { id: result.user._id.toString(), name: result.user.name, email: result.user.email },
        membership: {
          id: result.membership._id.toString(),
          workspaceId: result.membership.workspaceId.toString(),
          userId: result.membership.userId.toString(),
          role: result.membership.role,
          managerId: result.membership.managerId?.toString() ?? null,
          jobTitle: result.membership.jobTitle,
          joinedAt: result.membership.joinedAt,
        },
      },
    });
  } catch (error) {
    return next(error);
  } finally {
    await mongoSession.endSession();
  }
}
