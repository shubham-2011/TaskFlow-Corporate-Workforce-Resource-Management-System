import mongoose from 'mongoose';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';
import { ApiError } from '../lib/ApiError.js';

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
        role: membership.role,
      }));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function listMembers(req, res, next) {
  try {
    const memberships = await Membership.find({ workspaceId: req.params.workspaceId })
      .populate('userId', 'name email')
      .lean();
    const data = memberships
      .filter((membership) => membership.userId)
      .map((membership) => ({
        user: {
          id: membership.userId._id.toString(),
          name: membership.userId.name,
          email: membership.userId.email,
        },
        role: membership.role,
        joinedAt: membership.joinedAt,
      }));
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function addMember(req, res, next) {
  const mongoSession = await mongoose.startSession();
  try {
    let result;
    await mongoSession.withTransaction(async () => {
      const user = await User.findOne({ email: req.validatedBody.email })
        .select('_id')
        .session(mongoSession);
      if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'Registered user was not found');
      if (req.validatedBody.managerId) {
        if (String(req.validatedBody.managerId) === String(user._id)) {
          throw new ApiError(400, 'INVALID_MANAGER', 'A member cannot report to themselves');
        }
        const manager = await Membership.findOne({
          workspaceId: req.params.workspaceId,
          userId: req.validatedBody.managerId,
          role: { $in: ['super_admin', 'owner', 'manager'] },
        })
          .select('_id')
          .session(mongoSession);
        if (!manager) {
          throw new ApiError(400, 'INVALID_MANAGER', 'Manager must have an authorized role in this workspace');
        }
      }

      const [membership] = await Membership.create(
        [
          {
            workspaceId: req.params.workspaceId,
            userId: user._id,
            role: req.validatedBody.role,
            managerId: req.validatedBody.managerId ?? null,
          },
        ],
        { session: mongoSession },
      );
      await AuditEvent.create(
        [
          {
            actorId: req.auth.userId,
            workspaceId: req.params.workspaceId,
            action: 'workspace.member_added',
          },
        ],
        { session: mongoSession },
      );
      result = membership;
    });
    return res.status(201).json({
      data: {
        id: result._id.toString(),
        workspaceId: result.workspaceId.toString(),
        userId: result.userId.toString(),
        role: result.role,
        managerId: result.managerId?.toString() ?? null,
        joinedAt: result.joinedAt,
      },
    });
  } catch (error) {
    return next(error);
  } finally {
    await mongoSession.endSession();
  }
}
