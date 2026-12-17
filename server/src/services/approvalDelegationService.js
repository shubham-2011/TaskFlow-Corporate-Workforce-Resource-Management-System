import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { ApprovalDelegation } from '../models/ApprovalDelegation.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { User } from '../models/User.js';

const maximumDurationMs = 90 * 24 * 60 * 60 * 1000;

function eligibleRoles(scope, role) {
  return ['leave', 'resource_manager'].includes(scope) && role === 'manager';
}

function attachSession(query, session) {
  return session ? query.session(session) : query;
}

export async function findActiveDelegation({
  workspaceId,
  scope,
  delegatorId,
  delegateId,
  session,
  now = new Date(),
}) {
  const delegationQuery = ApprovalDelegation.findOne({
    workspaceId,
    scope,
    delegatorId,
    delegateId,
    revokedAt: null,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  });
  const delegation = await attachSession(delegationQuery, session);
  if (!delegation) return null;

  const delegatorQuery = Membership.findOne({ workspaceId, userId: delegatorId });
  const delegateQuery = Membership.findOne({ workspaceId, userId: delegateId });
  const [delegator, delegate, activeUsers] = await Promise.all([
    attachSession(delegatorQuery, session),
    attachSession(delegateQuery, session),
    attachSession(User.find({ _id: { $in: [delegatorId, delegateId] }, disabledAt: null }).select('_id'), session),
  ]);
  if (
    !delegator
    || !delegate
    || !eligibleRoles(scope, delegator.role)
    || !eligibleRoles(scope, delegate.role)
    || activeUsers.length !== 2
  ) return null;
  return delegation;
}

export async function claimActiveDelegation({ workspaceId, delegationId, delegateId, session }) {
  const now = new Date();
  const delegation = await ApprovalDelegation.findOneAndUpdate(
    {
      _id: delegationId,
      workspaceId,
      delegateId,
      revokedAt: null,
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    },
    { $inc: { usageCount: 1 }, $set: { lastUsedAt: now } },
    { session, returnDocument: 'after' },
  );
  if (!delegation) return null;

  const memberships = await Membership.updateMany(
    {
      workspaceId,
      userId: { $in: [delegation.delegatorId, delegateId] },
      role: 'manager',
    },
    { $inc: { approvalDelegationVersion: 1 } },
    { session, timestamps: false },
  );
  if (memberships.modifiedCount !== 2) return null;
  return delegation;
}

export async function getActiveDelegatorIds({ workspaceId, scope, delegateId }) {
  const now = new Date();
  const delegations = await ApprovalDelegation.find({
    workspaceId,
    scope,
    delegateId,
    revokedAt: null,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  })
    .select('delegatorId')
    .limit(100)
    .lean();
  const active = [];
  for (const delegation of delegations) {
    if (await findActiveDelegation({
      workspaceId,
      scope,
      delegatorId: delegation.delegatorId,
      delegateId,
      now,
    })) active.push(delegation.delegatorId);
  }
  return active;
}

export async function getActiveDelegateIds({ workspaceId, scope, delegatorId }) {
  const now = new Date();
  const delegations = await ApprovalDelegation.find({
    workspaceId,
    scope,
    delegatorId,
    revokedAt: null,
    startsAt: { $lte: now },
    endsAt: { $gt: now },
  })
    .select('delegateId')
    .limit(100)
    .lean();
  const active = [];
  for (const delegation of delegations) {
    if (await findActiveDelegation({
      workspaceId,
      scope,
      delegatorId,
      delegateId: delegation.delegateId,
      now,
    })) active.push(delegation.delegateId);
  }
  return active;
}

export async function listApprovalDelegations({ workspaceId, userId }) {
  const delegations = await ApprovalDelegation.find({
    workspaceId,
    $or: [{ delegatorId: userId }, { delegateId: userId }],
  })
    .populate('delegatorId', 'name')
    .populate('delegateId', 'name')
    .sort({ startsAt: -1, _id: -1 })
    .limit(100)
    .lean();
  return delegations.map((delegation) => ({
    ...delegation,
    delegatorId: delegation.delegatorId?._id?.toString() ?? delegation.delegatorId?.toString(),
    delegatorName: delegation.delegatorId?.name ?? 'Former employee',
    delegateId: delegation.delegateId?._id?.toString() ?? delegation.delegateId?.toString(),
    delegateName: delegation.delegateId?.name ?? 'Former employee',
    canRevoke: String(delegation.delegatorId?._id ?? delegation.delegatorId) === String(userId)
      && !delegation.revokedAt,
  }));
}

export async function createApprovalDelegation({ workspaceId, userId, role, body }) {
  if (!eligibleRoles(body.scope, role)) {
    throw new ApiError(403, 'DELEGATION_SCOPE_FORBIDDEN', 'Your role cannot delegate approvals in this scope');
  }
  if (String(body.delegateId) === String(userId)) {
    throw new ApiError(400, 'DELEGATION_SELF_FORBIDDEN', 'You cannot delegate approvals to yourself');
  }
  const now = new Date();
  if (
    body.startsAt.getTime() < now.getTime() - 60_000
    || body.endsAt <= body.startsAt
    || body.endsAt <= now
    || body.endsAt.getTime() - body.startsAt.getTime() > maximumDurationMs
  ) {
    throw new ApiError(400, 'DELEGATION_DATES_INVALID', 'Delegations must start now or later and last no more than 90 days');
  }

  return withTransaction(async (session) => {
    const delegator = await Membership.findOne({ workspaceId, userId, role }).session(session);
    if (!delegator) {
      throw new ApiError(403, 'DELEGATION_SCOPE_FORBIDDEN', 'Your workspace role cannot delegate approvals in this scope');
    }
    const delegate = await Membership.findOne({ workspaceId, userId: body.delegateId }).session(session);
    if (!delegate || !eligibleRoles(body.scope, delegate.role)) {
      throw new ApiError(400, 'DELEGATE_INELIGIBLE', 'Choose an active workspace member with an eligible approval role');
    }
    const activeUsers = await User.countDocuments({
      _id: { $in: [userId, body.delegateId] },
      disabledAt: null,
    }).session(session);
    if (activeUsers !== 2) {
      throw new ApiError(400, 'DELEGATE_INELIGIBLE', 'Both approver and delegate must be active workspace members');
    }

    await Membership.updateOne(
      { _id: delegator._id },
      { $inc: { approvalDelegationVersion: 1 } },
      { session },
    );
    const overlap = await ApprovalDelegation.exists({
      workspaceId,
      delegatorId: userId,
      scope: body.scope,
      revokedAt: null,
      startsAt: { $lt: body.endsAt },
      endsAt: { $gt: body.startsAt },
    }).session(session);
    if (overlap) {
      throw new ApiError(409, 'DELEGATION_OVERLAP', 'This approval scope already has an overlapping delegation');
    }

    const [delegation] = await ApprovalDelegation.create(
      [{
        workspaceId,
        delegatorId: userId,
        delegateId: body.delegateId,
        scope: body.scope,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
      }],
      { session },
    );
    await AuditEvent.create(
      [{
        actorId: userId,
        targetId: body.delegateId,
        workspaceId,
        action: `approval_delegation.created.${body.scope}`,
      }],
      { session },
    );
    return delegation;
  });
}

export async function revokeApprovalDelegation({ workspaceId, delegationId, userId }) {
  if (!mongoose.isValidObjectId(delegationId)) {
    throw new ApiError(404, 'DELEGATION_NOT_FOUND', 'Approval delegation was not found');
  }
  return withTransaction(async (session) => {
    const delegation = await ApprovalDelegation.findOneAndUpdate(
      { _id: delegationId, workspaceId, delegatorId: userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedBy: userId } },
      { returnDocument: 'after', session },
    );
    if (!delegation) {
      const exists = await ApprovalDelegation.exists({ _id: delegationId, workspaceId }).session(session);
      if (!exists) throw new ApiError(404, 'DELEGATION_NOT_FOUND', 'Approval delegation was not found');
      throw new ApiError(403, 'DELEGATION_REVOKE_FORBIDDEN', 'Only the original approver can revoke this delegation');
    }
    await AuditEvent.create(
      [{
        actorId: userId,
        targetId: delegation.delegateId,
        workspaceId,
        action: `approval_delegation.revoked.${delegation.scope}`,
      }],
      { session },
    );
    return delegation;
  });
}
