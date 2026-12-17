import { setVersionEtag } from '../lib/versionHeader.js';
import {
  cancelResourceRequest,
  createResourceRequest,
  decideResourceRequest,
  fulfillResourceRequest,
  getResourceRequest,
  listResourceRequestEvents,
  listResourceRequests,
  orderResourceRequest,
  receiveResourceRequest,
  submitResourceRequest,
  updateResourceRequest,
} from '../services/resourceRequestService.js';

function pagination(page, limit, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

export async function listResourceRequestsController(req, res, next) {
  try {
    const result = await listResourceRequests({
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

export async function createResourceRequestController(req, res, next) {
  try {
    const request = await createResourceRequest({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      membership: req.membership,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    res.location(`/api/v1/workspaces/${req.params.workspaceId}/resource-requests/${request._id}`);
    return res.status(201).json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function getResourceRequestController(req, res, next) {
  try {
    const request = await getResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function updateResourceRequestController(req, res, next) {
  try {
    const request = await updateResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      actorRole: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function submitResourceRequestController(req, res, next) {
  try {
    const request = await submitResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      actorRole: req.membership.role,
      ifMatch: req.get('If-Match'),
      responseMessage: req.validatedBody.responseMessage,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function decideResourceRequestController(req, res, next) {
  try {
    const request = await decideResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      decision: req.validatedBody.decision,
      comment: req.validatedBody.comment,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function cancelResourceRequestController(req, res, next) {
  try {
    const request = await cancelResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      actorRole: req.membership.role,
      ifMatch: req.get('If-Match'),
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function fulfillResourceRequestController(req, res, next) {
  try {
    const request = await fulfillResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      details: req.validatedBody.details,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function orderResourceRequestController(req, res, next) {
  try {
    const request = await orderResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function receiveResourceRequestController(req, res, next) {
  try {
    const request = await receiveResourceRequest({
      workspaceId: req.params.workspaceId,
      requestId: req.params.requestId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      notes: req.validatedBody.notes,
    });
    setVersionEtag(res, 'resource', request._id, request.version);
    return res.json({ data: request });
  } catch (error) {
    return next(error);
  }
}

export async function listResourceRequestEventsController(req, res, next) {
  try {
    const events = await listResourceRequestEvents({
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
