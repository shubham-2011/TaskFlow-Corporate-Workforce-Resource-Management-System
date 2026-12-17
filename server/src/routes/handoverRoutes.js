import { Router } from 'express';
import {
  acceptHandoverController,
  requestHandoverClarificationController,
  updateHandoverController,
} from '../controllers/handoverController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody } from '../middleware/validate.js';
import { clarifyHandoverSchema, updateHandoverSchema } from '../schemas/handoverSchemas.js';

const router = Router({ mergeParams: true });

router.patch('/:handoverId', requireWorkspaceRole(), validateBody(updateHandoverSchema), updateHandoverController);
router.post('/:handoverId/accept', requireWorkspaceRole(), acceptHandoverController);
router.post('/:handoverId/clarifications', requireWorkspaceRole(), validateBody(clarifyHandoverSchema), requestHandoverClarificationController);

export default router;
