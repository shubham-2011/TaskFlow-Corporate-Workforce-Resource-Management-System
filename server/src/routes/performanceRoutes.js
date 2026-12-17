import { Router } from 'express';
import {
  createMemberFeedbackController,
  getPerformanceIndicatorsController,
  listMemberFeedbackController,
  respondToFeedbackController,
} from '../controllers/performanceController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createFeedbackSchema,
  feedbackQuerySchema,
  feedbackResponseSchema,
  performanceQuerySchema,
} from '../schemas/performanceSchemas.js';

const router = Router({ mergeParams: true });

router.get(
  '/performance',
  requireWorkspaceRole(),
  validateQuery(performanceQuerySchema),
  getPerformanceIndicatorsController,
);

router.get(
  '/members/:memberId/feedback',
  requireWorkspaceRole(),
  validateQuery(feedbackQuerySchema),
  listMemberFeedbackController,
);
router.post(
  '/members/:memberId/feedback',
  requireWorkspaceRole('super_admin', 'owner', 'manager'),
  validateBody(createFeedbackSchema),
  createMemberFeedbackController,
);
router.post(
  '/feedback/:feedbackId/responses',
  requireWorkspaceRole(),
  validateBody(feedbackResponseSchema),
  respondToFeedbackController,
);

export default router;
