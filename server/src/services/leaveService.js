import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { parseIfMatch } from '../lib/versionHeader.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { LeaveEvent } from '../models/LeaveEvent.js';
import { LeaveRequest } from '../models/LeaveRequest.js';
import { Membership } from '../models/Membership.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';

const APPROVER_ROLES = ['super_admin', 'owner', 'manager'];

async function findApprover({ workspaceId, employeeId, membership, session }) {
  if (membership.managerId) {
    const manager = await Membership.findOne({
      workspaceId,
      userId: membership.managerId,
      role: { $in: APPROVER_ROLES },
    }).session(session);
    const activeManager =
      manager && (await User.exists({ _id: manager.userId, disabledAt: null }).session(session));
    if (!activeManager || String(manager.userId) === String(employeeId)) {
      throw new ApiError(409, 'APPROVER_UNAVAILABLE', 'Assigned manager cannot approve this request');
    }
    return manager.userId;
  }

  const candidates = await Membership.find({
    workspaceId,
    userId: { $ne: employeeId },
    role: { $in: APPROVER_ROLES },
  })
    .select('userId')
    .session(session);
  const activeCandidates = [];
  for (const candidate of candidates) {
    if (await User.exists({ _id: candidate.userId, disabledAt: null }).session(session)) {
      activeCandidates.push(candidate.userId);
    }
  }
  if (activeCandidates.length !== 1) {
    throw new ApiError(
      409,
      'APPROVER_REQUIRED',
      'Assign one active manager to this employee before submitting leave',
    );
  }
  return activeCandidates[0];
}

function assertCanView(request, userId, role) {
  if (
    String(request.employeeId) !== String(userId) &&
    String(request.approverId) !== String(userId) &&
    !(role === 'super_admin' && request.status === 'pending')
  ) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
}

function serializeEvent(event) {
  return {
    id: event._id.toString(),
    action: event.action,
    actorId: event.actorId.toString(),
    createdAt: event.createdAt,
  };
}

export async function createLeaveRequest({ workspaceId, employeeId, body }) {
  return withTransaction(async (session) => {
    const [request] = await LeaveRequest.create(
      [
        {
          workspaceId,
          employeeId,
          leaveType: body.leaveType,
          startDate: body.startDate,
          endDate: body.endDate,
          halfDayPeriod: body.halfDayPeriod ?? null,
          reason: body.reason,
        },
      ],
      { session },
    );
    await LeaveEvent.create(
      [
        {
          workspaceId,
          leaveRequestId: request._id,
          actorId: employeeId,
          action: 'created',
        },
      ],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: employeeId, workspaceId, action: 'leave.created' }],
      { session },
    );
    return LeaveRequest.findById(request._id)
      .select('+reason +decisionReason')
      .session(session);
  });
}

export async function listLeaveRequests({ workspaceId, userId, role, filters }) {
  const query = {
    workspaceId,
    $or: [
      { employeeId: userId },
      { approverId: userId },
      ...(role === 'super_admin' ? [{ status: 'pending' }] : []),
    ],
  };
  if (filters.status) query.status = filters.status;
  const [requests, total] = await Promise.all([
    LeaveRequest.find(query)
      .select('+reason +decisionReason')
      .populate('employeeId', 'name')
      .populate('approverId', 'name')
      .sort({ createdAt: -1, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    LeaveRequest.countDocuments(query),
  ]);
  const data = requests.map((request) => ({
    ...request,
    employeeName: request.employeeId?.name ?? 'Former employee',
    employeeId: request.employeeId?._id?.toString() ?? request.employeeId?.toString(),
    approverName: request.approverId?.name ?? null,
    approverId: request.approverId?._id?.toString() ?? request.approverId?.toString() ?? null,
  }));
  return { data, total };
}

export async function getLeaveRequest({ workspaceId, requestId, userId, role }) {
  if (!mongoose.isValidObjectId(requestId)) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
  const request = await LeaveRequest.findOne({ _id: requestId, workspaceId })
    .select('+reason +decisionReason')
    .lean();
  if (!request) {
    throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
  }
  assertCanView(request, userId, role);
  return request;
}

export async function submitLeaveRequest({ workspaceId, requestId, userId, ifMatch }) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOne({ _id: requestId, workspaceId })
      .select('+reason +decisionReason')
      .session(session);
    if (!request || String(request.employeeId) !== String(userId)) {
      throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
    }
    if (request.version !== version) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before submitting');
    }
    if (request.status !== 'draft') {
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'Only a draft leave request can be submitted');
    }

    const membership = await Membership.findOneAndUpdate(
      { workspaceId, userId },
      { $inc: { revision: 1 } },
      { returnDocument: 'after', session },
    );
    if (!membership) {
      throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace was not found');
    }
    const approverId = await findApprover({
      workspaceId,
      employeeId: userId,
      membership,
      session,
    });
    const overlap = await LeaveRequest.exists({
      workspaceId,
      employeeId: userId,
      _id: { $ne: request._id },
      status: { $in: ['pending', 'approved'] },
      startDate: { $lte: request.endDate },
      endDate: { $gte: request.startDate },
    }).session(session);
    if (overlap) {
      throw new ApiError(409, 'LEAVE_DATE_OVERLAP', 'This request overlaps another pending or approved leave');
    }

    const submitted = await LeaveRequest.findOneAndUpdate(
      { _id: request._id, workspaceId, status: 'draft', version },
      {
        $set: { status: 'pending', approverId, submittedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!submitted) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before submitting');
    }
    await LeaveEvent.create(
      [{ workspaceId, leaveRequestId: request._id, actorId: userId, action: 'submitted' }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'leave.submitted' }],
      { session },
    );
    return submitted;
  });
}

export async function decideLeaveRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  decision,
  reason,
}) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!request) {
      throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
    }
    if (String(request.employeeId) === String(userId)) {
      throw new ApiError(403, 'SELF_APPROVAL_FORBIDDEN', 'You cannot approve or reject your own leave');
    }
    const isSuperAdminOverride = role === 'super_admin'
      && String(request.approverId) !== String(userId);
    if (String(request.approverId) !== String(userId) && role !== 'super_admin') {
      throw new ApiError(403, 'NOT_ASSIGNED_APPROVER', 'This leave request is assigned to another approver');
    }
    const approverMembership = await Membership.findOne({
      workspaceId,
      userId,
      role: { $in: APPROVER_ROLES },
    }).session(session);
    if (!approverMembership) {
      throw new ApiError(403, 'FORBIDDEN', 'You no longer have permission to approve this leave');
    }
    if (request.status !== 'pending') {
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'Only pending leave requests can be decided');
    }
    if (request.version !== version) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before deciding');
    }

    const status = decision === 'approve' ? 'approved' : 'rejected';
    const updated = await LeaveRequest.findOneAndUpdate(
      { _id: request._id, workspaceId, status: 'pending', version },
      {
        $set: {
          status,
          decidedById: userId,
          decisionReason: reason,
          approvedAt: decision === 'approve' ? new Date() : null,
        },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!updated) {
      throw new ApiError(409, 'LEAVE_VERSION_CONFLICT', 'Leave request has changed; reload before deciding');
    }
    await LeaveEvent.create(
      [{ workspaceId, leaveRequestId: request._id, actorId: userId, action: status, details: reason }],
      { session },
    );
    await AuditEvent.create(
      [{
        actorId: userId,
        workspaceId,
        action: isSuperAdminOverride ? `leave.${status}_override` : `leave.${status}`,
      }],
      { session },
    );
    return updated;
  });
}

export async function cancelLeaveRequest({ workspaceId, requestId, userId, ifMatch }) {
  const version = parseIfMatch(ifMatch, 'leave', requestId);
  return withTransaction(async (session) => {
    const request = await LeaveRequest.findOneAndUpdate(
      {
        _id: requestId,
        workspaceId,
        employeeId: userId,
        status: { $in: ['draft', 'pending'] },
        version,
      },
      { $set: { status: 'cancelled' }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    )
      .select('+reason +decisionReason')
      .lean();
    if (!request) {
      const exists = await LeaveRequest.exists({ _id: requestId, workspaceId, employeeId: userId }).session(session);
      if (!exists) {
        throw new ApiError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request was not found');
      }
      throw new ApiError(409, 'LEAVE_STATE_CONFLICT', 'This leave request can no longer be cancelled');
    }
    await LeaveEvent.create(
      [{ workspaceId, leaveRequestId: request._id, actorId: userId, action: 'cancelled' }],
      { session },
    );
    await AuditEvent.create(
      [{ actorId: userId, workspaceId, action: 'leave.cancelled' }],
      { session },
    );
    return request;
  });
}

export async function getLeaveImpact({ workspaceId, requestId, userId, role }) {
  const request = await getLeaveRequest({ workspaceId, requestId, userId, role });
  const tasks = await Task.find({
    workspaceId,
    assigneeId: request.employeeId,
    archivedAt: null,
    status: { $ne: 'completed' },
    dueDate: { $gte: request.startDate, $lte: request.endDate },
  })
    .select('title status priority dueDate projectId version')
    .sort({ dueDate: 1, _id: 1 })
    .limit(100)
    .lean();
  return {
    leaveRequestId: request._id.toString(),
    employeeId: request.employeeId.toString(),
    leavePeriod: { startDate: request.startDate, endDate: request.endDate },
    tasks: tasks.map((task) => ({
      ...task,
      recommendedAction: 'manager_review',
    })),
    reassignmentRequiresManagerConfirmation: true,
  };
}

export async function getLeaveEvents({ workspaceId, requestId, userId, role }) {
  await getLeaveRequest({ workspaceId, requestId, userId, role });
  const events = await LeaveEvent.find({ workspaceId, leaveRequestId: requestId })
    .sort({ createdAt: 1, _id: 1 })
    .limit(100)
    .lean();
  return events.map(serializeEvent);
}
