import {
  createMemberFeedback,
  getPerformanceIndicators,
  listMemberFeedback,
  respondToFeedback,
} from '../services/performanceService.js';

export async function getPerformanceIndicatorsController(req, res, next) {
  try {
    const result = await getPerformanceIndicators({
      workspaceId: req.params.workspaceId,
      actorId: req.auth.userId,
      role: req.membership.role,
      query: req.validatedQuery,
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function listMemberFeedbackController(req, res, next) {
  try {
    const result = await listMemberFeedback({
      workspaceId: req.params.workspaceId,
      employeeId: req.params.memberId,
      actorId: req.auth.userId,
      role: req.membership.role,
      query: req.validatedQuery,
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

export async function createMemberFeedbackController(req, res, next) {
  try {
    const feedback = await createMemberFeedback({
      workspaceId: req.params.workspaceId,
      employeeId: req.params.memberId,
      actorId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.status(201).json({ data: feedback });
  } catch (error) {
    return next(error);
  }
}

export async function respondToFeedbackController(req, res, next) {
  try {
    const feedback = await respondToFeedback({
      workspaceId: req.params.workspaceId,
      feedbackId: req.params.feedbackId,
      actorId: req.auth.userId,
      message: req.validatedBody.message,
    });
    return res.json({ data: feedback });
  } catch (error) {
    return next(error);
  }
}
