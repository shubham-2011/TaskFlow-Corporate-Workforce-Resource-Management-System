import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { withTransaction } from '../lib/withTransaction.js';
import { parseIfMatch } from '../lib/versionHeader.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { Membership } from '../models/Membership.js';
import { Project } from '../models/Project.js';
import { PurchaseOrder } from '../models/PurchaseOrder.js';
import { ResourceRequest } from '../models/ResourceRequest.js';
import { ResourceRequestEvent } from '../models/ResourceRequestEvent.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { enqueueNotifications } from './notificationOutboxService.js';
import {
  claimActiveDelegation,
  findActiveDelegation,
  getActiveDelegateIds,
  getActiveDelegatorIds,
} from './approvalDelegationService.js';

function requestNotFound() {
  return new ApiError(404, 'RESOURCE_REQUEST_NOT_FOUND', 'Resource request was not found');
}

function versionConflict() {
  return new ApiError(409, 'RESOURCE_VERSION_CONFLICT', 'Resource request has changed; reload before continuing');
}

function isWorkspaceAdmin(role) {
  return ['super_admin', 'owner'].includes(role);
}

async function canView(request, userId, role) {
  const requesterId = request.requesterId?._id ?? request.requesterId;
  const managerId = request.managerId?._id ?? request.managerId;
  if (String(requesterId) === String(userId)) return true;
  if (isWorkspaceAdmin(role) && request.status !== 'draft') return true;
  if (
    request.status === 'manager_review' &&
    String(managerId) === String(userId) &&
    role === 'manager'
  ) return true;
  if (request.status === 'manager_review' && role === 'manager' && managerId) {
    return Boolean(await findActiveDelegation({
      workspaceId: request.workspaceId,
      scope: 'resource_manager',
      delegatorId: managerId,
      delegateId: userId,
    }));
  }
  if (['finance', 'procurement'].includes(role)) {
    return ['finance_review', 'approved', 'ordered', 'fulfilled'].includes(request.status);
  }
  return ['it_review', 'finance_review', 'approved', 'ordered', 'fulfilled'].includes(request.status)
    && role === 'it_admin';
}

async function assertRelatedRecords({ workspaceId, projectId, taskId, userId, role, session }) {
  if (projectId && !(await Project.exists({ _id: projectId, workspaceId }).session(session))) {
    throw new ApiError(404, 'PROJECT_NOT_FOUND', 'Related project was not found');
  }
  if (taskId) {
    const task = await Task.findOne({ _id: taskId, workspaceId })
      .select('projectId createdBy assigneeId')
      .session(session);
    if (!task) throw new ApiError(404, 'TASK_NOT_FOUND', 'Related task was not found');
    if (projectId && String(task.projectId) !== String(projectId)) {
      throw new ApiError(400, 'RESOURCE_LINK_MISMATCH', 'The task must belong to the selected project');
    }
    const canLinkAnyTask = ['super_admin', 'owner', 'manager'].includes(role);
    const isOwnTask = role === 'employee'
      && (String(task.createdBy) === String(userId) || String(task.assigneeId) === String(userId));
    if (!canLinkAnyTask && !isOwnTask) {
      throw new ApiError(404, 'TASK_NOT_FOUND', 'Related task was not found');
    }
  }
}

async function activeRoleRecipients(workspaceId, roles, session) {
  const memberships = await Membership.find({ workspaceId, role: { $in: roles } })
    .select('userId')
    .session(session);
  if (!memberships.length) return [];
  const activeUsers = await User.find({
    _id: { $in: memberships.map((membership) => membership.userId) },
    disabledAt: null,
  })
    .select('_id')
    .session(session);
  return activeUsers.map((user) => user._id);
}

async function resourceNotificationRecipients({ session, request, action, stage }) {
  if (['rejected', 'information_requested', 'ordered', 'fulfilled'].includes(action)) {
    const activeRequester = await User.exists({ _id: request.requesterId, disabledAt: null }).session(session);
    if (activeRequester) return [request.requesterId];
  }
  if (action === 'received') {
    const activeRequester = await User.exists({ _id: request.requesterId, disabledAt: null }).session(session);
    return [
      ...(activeRequester ? [request.requesterId] : []),
      ...await activeRoleRecipients(request.workspaceId, ['it_admin'], session),
    ];
  }
  if (action === 'submitted' && request.managerId) {
    return [
      request.managerId,
      ...await getActiveDelegateIds({
        workspaceId: request.workspaceId,
        scope: 'resource_manager',
        delegatorId: request.managerId,
      }),
    ];
  }
  if (action === 'submitted') return activeRoleRecipients(request.workspaceId, ['it_admin'], session);
  if (action === 'information_submitted') {
    stage = request.status;
  } else if (action !== 'approved') {
    return [];
  }
  if (action === 'information_submitted' && stage === 'manager_review' && request.managerId) {
    return [
      request.managerId,
      ...await getActiveDelegateIds({
        workspaceId: request.workspaceId,
        scope: 'resource_manager',
        delegatorId: request.managerId,
      }),
    ];
  }
  if (action === 'approved' && stage === 'manager_review') {
    return activeRoleRecipients(request.workspaceId, ['it_admin'], session);
  }
  if (action === 'approved' && stage === 'it_review') {
    if (request.requiresPurchase) {
      return activeRoleRecipients(request.workspaceId, ['finance', 'procurement'], session);
    }
    const activeRequester = await User.exists({ _id: request.requesterId, disabledAt: null }).session(session);
    return activeRequester ? [request.requesterId] : [];
  }
  if (action === 'information_submitted' && stage === 'it_review') {
    return activeRoleRecipients(request.workspaceId, ['it_admin'], session);
  }
  if (stage === 'finance_review') {
    return activeRoleRecipients(request.workspaceId, ['finance', 'procurement'], session);
  }
  return [];
}

async function writeEvent({
  session,
  request,
  actorId,
  actorRole,
  action,
  stage,
  comment = '',
  isOverride = false,
  delegatedFromId = null,
  delegationId = null,
}) {
  const [event] = await ResourceRequestEvent.create(
    [{
      workspaceId: request.workspaceId,
      requestId: request._id,
      actorId,
      delegatedFromId,
      delegationId,
      actorRole,
      action,
      stage,
      comment,
      isOverride,
    }],
    { session },
  );
  const recipients = await resourceNotificationRecipients({ session, request, action, stage });
  await enqueueNotifications({
    session,
    workspaceId: request.workspaceId,
    recipientIds: recipients,
    sourceEventId: event._id,
    type: `resource_request.${action}`,
    resourceType: 'resource_request',
    resourceId: request._id,
    title: 'Resource request update',
    message: action === 'submitted'
      ? 'A resource request is ready for review.'
      : `Your resource request is now ${request.status.replaceAll('_', ' ')}.`,
  });
}

async function writeAudit(session, actorId, workspaceId, action) {
  await AuditEvent.create([{ actorId, workspaceId, action }], { session });
}

function serializeRequest(request) {
  const serialized = { ...request };
  delete serialized.paymentRequirements;
  if (!['hardware', 'software', 'access', 'cloud', 'other'].includes(serialized.category)) {
    serialized.category = 'other';
  }
  return {
    ...serialized,
    requesterName: request.requesterId?.name ?? 'Former employee',
    requesterId: request.requesterId?._id?.toString() ?? request.requesterId?.toString(),
    managerName: request.managerId?.name ?? null,
    managerId: request.managerId?._id?.toString() ?? request.managerId?.toString() ?? null,
    projectName: request.projectId?.name ?? null,
    projectId: request.projectId?._id?.toString() ?? request.projectId?.toString() ?? null,
    taskTitle: request.taskId?.title ?? null,
    taskId: request.taskId?._id?.toString() ?? request.taskId?.toString() ?? null,
  };
}

export async function createResourceRequest({ workspaceId, userId, membership, body }) {
  return withTransaction(async (session) => {
    await assertRelatedRecords({
      workspaceId,
      projectId: body.projectId,
      taskId: body.taskId,
      userId,
      role: membership.role,
      session,
    });
    const [request] = await ResourceRequest.create(
      [{
        workspaceId,
        requesterId: userId,
        managerId: membership.managerId ?? null,
        ...body,
      }],
      { session },
    );
    await writeEvent({
      session,
      request,
      actorId: userId,
      actorRole: membership.role,
      action: 'created',
      stage: null,
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.created');
    return request;
  });
}

export async function listResourceRequests({ workspaceId, userId, role, filters }) {
  const visibility = [{ requesterId: userId }];
  if (role === 'manager') {
    visibility.push({ managerId: userId, status: 'manager_review' });
    const delegatedManagerIds = await getActiveDelegatorIds({
      workspaceId,
      scope: 'resource_manager',
      delegateId: userId,
    });
    if (delegatedManagerIds.length) {
      visibility.push({ managerId: { $in: delegatedManagerIds }, status: 'manager_review' });
    }
  } else if (role === 'it_admin') {
    visibility.push({ status: { $in: ['it_review', 'finance_review', 'approved', 'ordered', 'fulfilled'] } });
  } else if (['finance', 'procurement'].includes(role)) {
    visibility.push({ status: { $in: ['finance_review', 'approved', 'ordered', 'fulfilled'] } });
  } else if (isWorkspaceAdmin(role)) {
    visibility.push({ status: { $ne: 'draft' } });
  }
  const query = { workspaceId, $or: visibility };
  if (filters.status) query.status = filters.status;
  if (filters.category) query.category = filters.category;

  const [requests, total] = await Promise.all([
    ResourceRequest.find(query)
      .populate('requesterId', 'name')
      .populate('managerId', 'name')
      .populate('projectId', 'name')
      .populate('taskId', 'title')
      .sort({ updatedAt: -1, _id: 1 })
      .skip((filters.page - 1) * filters.limit)
      .limit(filters.limit)
      .lean(),
    ResourceRequest.countDocuments(query),
  ]);
  return { data: requests.map(serializeRequest), total };
}

export async function getResourceRequest({ workspaceId, requestId, userId, role }) {
  if (!mongoose.isValidObjectId(requestId)) throw requestNotFound();
  const request = await ResourceRequest.findOne({ _id: requestId, workspaceId })
    .populate('requesterId', 'name')
    .populate('managerId', 'name')
    .populate('projectId', 'name')
    .populate('taskId', 'title')
    .lean();
  if (!request || !(await canView(request, userId, role))) throw requestNotFound();
  return serializeRequest(request);
}

export async function updateResourceRequest({
  workspaceId,
  requestId,
  userId,
  actorRole,
  ifMatch,
  body,
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current || String(current.requesterId) !== String(userId)) throw requestNotFound();
    if (current.version !== version) throw versionConflict();
    if (!['draft', 'needs_information'].includes(current.status)) {
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'Only a draft or information-requested item can be edited');
    }
    const projectId = body.projectId === undefined ? current.projectId : body.projectId;
    const taskId = body.taskId === undefined ? current.taskId : body.taskId;
    await assertRelatedRecords({
      workspaceId,
      projectId,
      taskId,
      userId,
      role: actorRole,
      session,
    });
    const updates = { ...body };
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, requesterId: userId, version, status: current.status },
      { $set: updates, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) throw versionConflict();
    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole,
      action: 'updated',
      stage: current.status === 'needs_information' ? current.resumeStage : null,
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.updated');
    return updated;
  });
}

export async function submitResourceRequest({
  workspaceId,
  requestId,
  userId,
  actorRole,
  ifMatch,
  responseMessage = '',
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current || String(current.requesterId) !== String(userId)) throw requestNotFound();
    if (current.version !== version) throw versionConflict();
    if (!['draft', 'needs_information'].includes(current.status)) {
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'Only a draft or information-requested item can be submitted');
    }
    let status;
    if (current.status === 'needs_information') {
      status = current.resumeStage;
      if (!['manager_review', 'it_review', 'finance_review'].includes(status)) {
        throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'The request has no valid review stage to resume');
      }
    } else if (current.managerId) {
      status = 'manager_review';
    } else if (actorRole === 'super_admin') {
      status = 'it_review';
    } else {
      throw new ApiError(409, 'RESOURCE_MANAGER_REQUIRED', 'Assign a manager before submitting this request');
    }
    if (status === 'manager_review') {
      const managerMembership = await Membership.findOne({
        workspaceId,
        userId: current.managerId,
        role: { $in: ['super_admin', 'owner', 'manager'] },
      }).session(session);
      const activeManager = managerMembership
        && await User.exists({ _id: current.managerId, disabledAt: null }).session(session);
      if (!activeManager) {
        throw new ApiError(409, 'RESOURCE_MANAGER_UNAVAILABLE', 'Assign an active manager before submitting');
      }
    }
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, requesterId: userId, version, status: current.status },
      {
        $set: { status, resumeStage: null },
        $inc: { version: 1 },
      },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) throw versionConflict();
    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole,
      action: current.status === 'needs_information' ? 'information_submitted' : 'submitted',
      stage: status,
      comment: current.status === 'needs_information' ? responseMessage : '',
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.submitted');
    return updated;
  });
}

export async function decideResourceRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  decision,
  comment,
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current) throw requestNotFound();
    if (String(current.requesterId) === String(userId)) {
      throw new ApiError(403, 'RESOURCE_SELF_DECISION_FORBIDDEN', 'You cannot review your own request');
    }
    if (current.version !== version) throw versionConflict();
    const isDirectManager = current.status === 'manager_review'
      && role === 'manager'
      && String(current.managerId) === String(userId);
    const managerDelegation = current.status === 'manager_review'
      && role === 'manager'
      && !isDirectManager
      ? await findActiveDelegation({
        workspaceId,
        scope: 'resource_manager',
        delegatorId: current.managerId,
        delegateId: userId,
        session,
      })
      : null;
    const claimedManagerDelegation = managerDelegation
      ? await claimActiveDelegation({
        workspaceId,
        delegationId: managerDelegation._id,
        delegateId: userId,
        session,
      })
      : null;
    const isManager = isDirectManager || Boolean(claimedManagerDelegation);
    const isItReview = current.status === 'it_review' && role === 'it_admin';
    const isFinanceReview = current.status === 'finance_review'
      && ['finance', 'procurement'].includes(role);
    const isOverride = role === 'super_admin'
      && ['manager_review', 'it_review', 'finance_review'].includes(current.status);
    if (!isManager && !isItReview && !isFinanceReview && !isOverride) {
      throw new ApiError(403, 'RESOURCE_STAGE_FORBIDDEN', 'You are not authorized to decide this workflow stage');
    }
    const stage = current.status;
    let status;
    let resumeStage = null;
    let action;
    if (decision === 'approve') {
      if (stage === 'manager_review') status = 'it_review';
      else if (stage === 'it_review' && current.requiresPurchase) status = 'finance_review';
      else status = 'approved';
      action = 'approved';
    } else if (decision === 'reject') {
      status = 'rejected';
      action = 'rejected';
    } else {
      status = 'needs_information';
      resumeStage = stage;
      action = 'information_requested';
    }
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, status: stage, version },
      { $set: { status, resumeStage }, $inc: { version: 1 } },
      { returnDocument: 'after', runValidators: true, session },
    );
    if (!updated) throw versionConflict();
    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole: role,
      action,
      stage,
      comment,
      isOverride,
      delegatedFromId: claimedManagerDelegation ? current.managerId : null,
      delegationId: claimedManagerDelegation?._id ?? null,
    });
    await writeAudit(
      session,
      userId,
      workspaceId,
      `resource_request.${action}${claimedManagerDelegation ? '_delegated' : isOverride ? '_override' : ''}`,
    );
    return updated;
  });
}

export async function cancelResourceRequest({
  workspaceId,
  requestId,
  userId,
  actorRole,
  ifMatch,
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOneAndUpdate(
      {
        _id: requestId,
        workspaceId,
        requesterId: userId,
        status: { $in: ['draft', 'manager_review', 'needs_information'] },
        version,
      },
      { $set: { status: 'cancelled', resumeStage: null }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!current) {
      const existing = await ResourceRequest.findOne({
        _id: requestId,
        workspaceId,
        requesterId: userId,
      }).select('version status').session(session);
      if (!existing) throw requestNotFound();
      if (existing.version !== version) throw versionConflict();
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'This request can no longer be cancelled');
    }
    await writeEvent({
      session,
      request: current,
      actorId: userId,
      actorRole,
      action: 'cancelled',
      stage: null,
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.cancelled');
    return current;
  });
}

export async function fulfillResourceRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  details,
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current) throw requestNotFound();
    if (String(current.requesterId) === String(userId)) {
      throw new ApiError(403, 'RESOURCE_SELF_FULFILLMENT_FORBIDDEN', 'You cannot fulfil your own request');
    }
    if (!['it_admin', 'super_admin'].includes(role)) {
      throw new ApiError(403, 'RESOURCE_STAGE_FORBIDDEN', 'Only IT administrators can record fulfilment');
    }
    if (current.status !== 'approved') {
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'Only an approved request can be fulfilled');
    }
    if (current.requiresPurchase && !current.receivedAt) {
      throw new ApiError(409, 'RESOURCE_RECEIPT_REQUIRED', 'Order and receive the purchase before fulfilling this request');
    }
    if (current.version !== version) throw versionConflict();
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, status: 'approved', version },
      { $set: { status: 'fulfilled' }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw versionConflict();
    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole: role,
      action: 'fulfilled',
      stage: 'it_review',
      comment: details,
      isOverride: role === 'super_admin',
    });
    await writeAudit(
      session,
      userId,
      workspaceId,
      role === 'super_admin' ? 'resource_request.fulfilled_override' : 'resource_request.fulfilled',
    );
    return updated;
  });
}

export async function orderResourceRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  body,
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current) throw requestNotFound();
    if (String(current.requesterId) === String(userId)) {
      throw new ApiError(403, 'RESOURCE_SELF_ORDER_FORBIDDEN', 'You cannot place an order for your own request');
    }
    if (!['procurement', 'finance', 'super_admin'].includes(role)) {
      throw new ApiError(403, 'RESOURCE_STAGE_FORBIDDEN', 'Only procurement or finance roles can record purchase orders');
    }
    if (
      !current.requiresPurchase
      || current.status !== 'approved'
      || current.purchaseOrderId
      || current.receivedAt
    ) {
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'Only an approved purchase request can be ordered');
    }
    if (current.version !== version) throw versionConflict();

    const now = new Date();
    const [po] = await PurchaseOrder.create(
      [
        {
          workspaceId,
          requestId: current._id,
          vendor: body.vendor,
          amount: body.amount,
          orderReference: body.orderReference ?? '',
          status: 'ordered',
          orderedBy: userId,
          orderedAt: now,
        },
      ],
      { session },
    );
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, status: 'approved', version },
      { $set: { status: 'ordered', purchaseOrderId: po._id, orderedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw versionConflict();

    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole: role,
      action: 'ordered',
      stage: 'finance_review',
      comment: `${body.vendor} (${body.amount})`,
      isOverride: role === 'super_admin',
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.ordered');
    return updated;
  });
}

export async function receiveResourceRequest({
  workspaceId,
  requestId,
  userId,
  role,
  ifMatch,
  notes = '',
}) {
  const version = parseIfMatch(ifMatch, 'resource', requestId);
  return withTransaction(async (session) => {
    const current = await ResourceRequest.findOne({ _id: requestId, workspaceId }).session(session);
    if (!current) throw requestNotFound();
    if (!['procurement', 'it_admin', 'super_admin'].includes(role)) {
      throw new ApiError(403, 'RESOURCE_STAGE_FORBIDDEN', 'Only procurement or IT administrators can record receipt');
    }
    if (current.status !== 'ordered') {
      throw new ApiError(409, 'RESOURCE_STATE_CONFLICT', 'Only an ordered request can be marked received');
    }
    if (current.version !== version) throw versionConflict();

    const now = new Date();
    if (!current.purchaseOrderId) {
      throw new ApiError(409, 'RESOURCE_ORDER_NOT_FOUND', 'The purchase order for this request was not found');
    }
    const purchaseOrder = await PurchaseOrder.findOneAndUpdate(
      { _id: current.purchaseOrderId, workspaceId, requestId, status: 'ordered' },
      { $set: { status: 'received', receivedBy: userId, receivedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!purchaseOrder) {
      throw new ApiError(409, 'RESOURCE_ORDER_STATE_CONFLICT', 'The purchase order is no longer awaiting receipt');
    }
    const updated = await ResourceRequest.findOneAndUpdate(
      { _id: requestId, workspaceId, status: 'ordered', version },
      { $set: { status: 'approved', receivedAt: now }, $inc: { version: 1 } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw versionConflict();

    await writeEvent({
      session,
      request: updated,
      actorId: userId,
      actorRole: role,
      action: 'received',
      stage: null,
      comment: notes,
      isOverride: role === 'super_admin',
    });
    await writeAudit(session, userId, workspaceId, 'resource_request.received');
    return updated;
  });
}

export async function listResourceRequestEvents({ workspaceId, requestId, userId, role }) {
  if (!mongoose.isValidObjectId(requestId)) throw requestNotFound();
  const request = await ResourceRequest.findOne({ _id: requestId, workspaceId }).lean();
  if (!request || !(await canView(request, userId, role))) throw requestNotFound();
  const events = await ResourceRequestEvent.find({ workspaceId, requestId })
    .populate('actorId', 'name')
    .populate('delegatedFromId', 'name')
    .sort({ createdAt: 1, _id: 1 })
    .limit(100)
    .lean();
  return events.map((event) => ({
    id: event._id.toString(),
    action: event.action,
    stage: event.stage,
    actorRole: event.actorRole,
    actorId: event.actorId?._id?.toString() ?? event.actorId?.toString(),
    actorName: event.actorId?.name ?? 'Former employee',
    delegatedFromId: event.delegatedFromId?._id?.toString() ?? null,
    delegatedFromName: event.delegatedFromId?.name ?? null,
    delegationId: event.delegationId?.toString() ?? null,
    isOverride: event.isOverride,
    comment: event.comment,
    createdAt: event.createdAt,
  }));
}
