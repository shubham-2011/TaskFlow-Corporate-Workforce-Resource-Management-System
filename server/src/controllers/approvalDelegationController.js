import {
  createApprovalDelegation,
  listApprovalDelegations,
  revokeApprovalDelegation,
} from '../services/approvalDelegationService.js';

export async function listApprovalDelegationsController(req, res, next) {
  try {
    const data = await listApprovalDelegations({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function createApprovalDelegationController(req, res, next) {
  try {
    const data = await createApprovalDelegation({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
      body: req.validatedBody,
    });
    return res.status(201).json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function revokeApprovalDelegationController(req, res, next) {
  try {
    const data = await revokeApprovalDelegation({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      delegationId: req.params.delegationId,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
