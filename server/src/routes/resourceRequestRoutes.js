import { Router } from 'express';
import {
  cancelResourceRequestController,
  createResourceRequestController,
  decideResourceRequestController,
  fulfillResourceRequestController,
  getResourceRequestController,
  listResourceRequestEventsController,
  listResourceRequestsController,
  submitResourceRequestController,
  updateResourceRequestController,
} from '../controllers/resourceRequestController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createResourceRequestSchema,
  listResourceRequestsQuerySchema,
  resourceDecisionSchema,
  resourceFulfillmentSchema,
  updateResourceRequestSchema,
} from '../schemas/resourceRequestSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(listResourceRequestsQuerySchema), listResourceRequestsController);
router.post('/', requireWorkspaceRole(), validateBody(createResourceRequestSchema), createResourceRequestController);
router.get('/:requestId/events', requireWorkspaceRole(), listResourceRequestEventsController);
router.post('/:requestId/submissions', requireWorkspaceRole(), submitResourceRequestController);
router.post('/:requestId/decisions', requireWorkspaceRole(), validateBody(resourceDecisionSchema), decideResourceRequestController);
router.post('/:requestId/cancellations', requireWorkspaceRole(), cancelResourceRequestController);
router.post('/:requestId/fulfillments', requireWorkspaceRole(), validateBody(resourceFulfillmentSchema), fulfillResourceRequestController);
router.get('/:requestId', requireWorkspaceRole(), getResourceRequestController);
router.patch('/:requestId', requireWorkspaceRole(), validateBody(updateResourceRequestSchema), updateResourceRequestController);

export default router;
