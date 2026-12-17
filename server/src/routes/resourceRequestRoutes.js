import { Router } from 'express';
import {
  cancelResourceRequestController,
  createResourceRequestController,
  decideResourceRequestController,
  fulfillResourceRequestController,
  getResourceRequestController,
  listResourceRequestEventsController,
  listResourceRequestsController,
  orderResourceRequestController,
  receiveResourceRequestController,
  submitResourceRequestController,
  updateResourceRequestController,
} from '../controllers/resourceRequestController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { idempotency } from '../middleware/idempotency.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createResourceRequestSchema,
  listResourceRequestsQuerySchema,
  resourceDecisionSchema,
  resourceFulfillmentSchema,
  resourceOrderSchema,
  resourceReceiptSchema,
  updateResourceRequestSchema,
  resourceSubmissionSchema,
} from '../schemas/resourceRequestSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(listResourceRequestsQuerySchema), listResourceRequestsController);
router.post('/', requireWorkspaceRole(), validateBody(createResourceRequestSchema), idempotency, createResourceRequestController);
router.get('/:requestId/events', requireWorkspaceRole(), listResourceRequestEventsController);
router.post('/:requestId/submissions', requireWorkspaceRole(), validateBody(resourceSubmissionSchema), idempotency, submitResourceRequestController);
router.post('/:requestId/decisions', requireWorkspaceRole(), validateBody(resourceDecisionSchema), idempotency, decideResourceRequestController);
router.post('/:requestId/orders', requireWorkspaceRole(), validateBody(resourceOrderSchema), idempotency, orderResourceRequestController);
router.post('/:requestId/receipts', requireWorkspaceRole(), validateBody(resourceReceiptSchema), idempotency, receiveResourceRequestController);
router.post('/:requestId/cancellations', requireWorkspaceRole(), idempotency, cancelResourceRequestController);
router.post('/:requestId/fulfillments', requireWorkspaceRole(), validateBody(resourceFulfillmentSchema), idempotency, fulfillResourceRequestController);
router.get('/:requestId', requireWorkspaceRole(), getResourceRequestController);
router.patch('/:requestId', requireWorkspaceRole(), validateBody(updateResourceRequestSchema), updateResourceRequestController);

export default router;
