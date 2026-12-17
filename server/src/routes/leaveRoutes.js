import { Router } from 'express';
import {
  approveLeaveRequestController,
  cancelLeaveRequestController,
  createLeaveRequestController,
  getLeaveEventsController,
  getLeaveImpactController,
  getLeaveRequestController,
  listLeaveRequestsController,
  rejectLeaveRequestController,
  submitLeaveRequestController,
} from '../controllers/leaveController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { idempotency } from '../middleware/idempotency.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createLeaveRequestSchema,
  leaveDecisionSchema,
  listLeaveRequestsQuerySchema,
  rejectLeaveSchema,
} from '../schemas/leaveSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(listLeaveRequestsQuerySchema), listLeaveRequestsController);
router.post('/', requireWorkspaceRole(), validateBody(createLeaveRequestSchema), idempotency, createLeaveRequestController);
router.get('/:requestId/impact', requireWorkspaceRole(), getLeaveImpactController);
router.get('/:requestId/events', requireWorkspaceRole(), getLeaveEventsController);
router.get('/:requestId', requireWorkspaceRole(), getLeaveRequestController);
router.post('/:requestId/submit', requireWorkspaceRole(), idempotency, submitLeaveRequestController);
router.post(
  '/:requestId/approve',
  requireWorkspaceRole(),
  validateBody(leaveDecisionSchema),
  idempotency,
  approveLeaveRequestController,
);
router.post(
  '/:requestId/reject',
  requireWorkspaceRole(),
  validateBody(rejectLeaveSchema),
  idempotency,
  rejectLeaveRequestController,
);
router.post('/:requestId/cancel', requireWorkspaceRole(), idempotency, cancelLeaveRequestController);

export default router;
