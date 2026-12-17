import { listAtRiskTasks } from '../services/atRiskService.js';

export async function listAtRiskTasksController(req, res, next) {
  try {
    const result = await listAtRiskTasks({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
      filters: req.validatedQuery,
    });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
}
