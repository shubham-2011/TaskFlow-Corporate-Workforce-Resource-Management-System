import { Router } from 'express';
import {
  createApprovalDelegationController,
  listApprovalDelegationsController,
  revokeApprovalDelegationController,
} from '../controllers/approvalDelegationController.js';
import { idempotency } from '../middleware/idempotency.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody } from '../middleware/validate.js';
import { createApprovalDelegationSchema } from '../schemas/approvalDelegationSchemas.js';

const router = Router({ mergeParams: true });
const approverRoles = ['manager'];

router.get('/', requireWorkspaceRole(...approverRoles), listApprovalDelegationsController);
router.post(
  '/',
  requireWorkspaceRole(...approverRoles),
  validateBody(createApprovalDelegationSchema),
  idempotency,
  createApprovalDelegationController,
);
router.post(
  '/:delegationId/revocations',
  requireWorkspaceRole(),
  idempotency,
  revokeApprovalDelegationController,
);

export default router;
