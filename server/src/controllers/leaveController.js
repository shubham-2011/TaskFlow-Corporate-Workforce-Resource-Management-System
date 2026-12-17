import { setVersionEtag } from '../lib/versionHeader.js';
import {
  cancelLeaveRequest,
  createLeaveRequest,
  decideLeaveRequest,
  getLeaveEvents,
  getLeaveImpact,
  getLeaveRequest,
  listLeaveRequests,
  submitLeaveRequest,
} from '../services/leaveService.js';

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listLeaveRequestsController(req, res, next) {
  try {
    const result = await listLeaveRequests({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
      filters: req.validatedQuery,
    });
    return res.json({
      data: result.data,
      pagination: pagination(req.validatedQuery.page, req.validatedQuery.limit, result.total),
    });
  } catch (error) {
    return next(error);
  }
}

export async function createLeaveRequestController(req, res, next) {
  try {
    const request = await createLeaveRequest({
      workspaceId: req.params.workspaceId,
      employeeId: req.auth.userId,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.status(201).json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function getLeaveRequestController(req, res, next) {
  try {
    const request = await getLeaveRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function submitLeaveRequestController(req, res, next) {
  try {
    const request = await submitLeaveRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      ifMatch: req.get('If-Match'),
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function approveLeaveRequestController(req, res, next) {
  try {
    const request = await decideLeaveRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      decision: 'approve',
      reason: req.validatedBody.reason,
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function rejectLeaveRequestController(req, res, next) {
  try {
    const request = await decideLeaveRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      decision: 'reject',
      reason: req.validatedBody.reason,
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function cancelLeaveRequestController(req, res, next) {
  try {
    const request = await cancelLeaveRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
    });
    setVersionEtag(res, 'leave', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function getLeaveImpactController(req, res, next) {
  try {
    const impact = await getLeaveImpact({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data: impact });
  } catch (error) {
    return next(error);
  }
}

export async function getLeaveEventsController(req, res, next) {
  try {
    const events = await getLeaveEvents({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data: events });
  } catch (error) {
    return next(error);
  }
}
