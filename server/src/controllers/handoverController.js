import { setVersionEtag } from '../lib/versionHeader.js';
import {
  acceptHandover,
  createTaskHandover,
  listTaskAssignments,
  listTaskHandovers,
  requestHandoverClarification,
  updateHandover,
} from '../services/handoverService.js';

export async function listTaskAssignmentsController(req, res, next) {
  try {
    const data = await listTaskAssignments({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function listTaskHandoversController(req, res, next) {
  try {
    const data = await listTaskHandovers({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function createTaskHandoverController(req, res, next) {
  try {
    const data = await createTaskHandover({
      workspaceId: req.params.workspaceId,
      taskId: req.params.taskId,
      userId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    setVersionEtag(res, 'handover', data._id, data.version);
    return res.status(201).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function updateHandoverController(req, res, next) {
  try {
    const data = await updateHandover({
      workspaceId: req.params.workspaceId,
      handoverId: req.params.handoverId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      body: req.validatedBody,
    });
    setVersionEtag(res, 'handover', data._id, data.version);
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function acceptHandoverController(req, res, next) {
  try {
    const data = await acceptHandover({
      workspaceId: req.params.workspaceId,
      handoverId: req.params.handoverId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
    });
    setVersionEtag(res, 'handover', data._id, data.version);
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function requestHandoverClarificationController(req, res, next) {
  try {
    const data = await requestHandoverClarification({
      workspaceId: req.params.workspaceId,
      handoverId: req.params.handoverId,
      userId: req.auth.userId,
      role: req.membership.role,
      ifMatch: req.get('If-Match'),
      note: req.validatedBody.note,
    });
    setVersionEtag(res, 'handover', data._id, data.version);
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
