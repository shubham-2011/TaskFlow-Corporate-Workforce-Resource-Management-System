import { getDashboardSummary } from '../services/dashboardService.js';

export async function dashboardSummary(req, res, next) {
  try {
    const data = await getDashboardSummary({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      role: req.membership.role,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
