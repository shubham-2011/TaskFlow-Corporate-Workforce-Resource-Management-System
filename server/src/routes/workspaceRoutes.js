import { Router } from 'express';
import { dashboardSummary } from '../controllers/dashboardController.js';
import {
  addMember,
  listMembers,
  listWorkspaces,
  searchMemberCandidates,
  updateMemberDetails,
} from '../controllers/workspaceController.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import atRiskRoutes from './atRiskRoutes.js';
import approvalDelegationRoutes from './approvalDelegationRoutes.js';
import {
  addMemberSchema,
  memberCandidateSearchSchema,
  updateMemberSchema,
} from '../schemas/workspaceSchemas.js';
import leaveRoutes from './leaveRoutes.js';
import capacityRoutes from './capacityRoutes.js';
import handoverRoutes from './handoverRoutes.js';
import inventoryRoutes from './inventoryRoutes.js';
import notificationRoutes from './notificationRoutes.js';
import performanceRoutes from './performanceRoutes.js';
import projectRoutes from './projectRoutes.js';
import resourceRequestRoutes from './resourceRequestRoutes.js';
import taskRoutes from './taskRoutes.js';

const router = Router();

router.use(authenticate);
router.get('/', listWorkspaces);
router.get('/:workspaceId/members', requireWorkspaceRole(), listMembers);
router.get(
  '/:workspaceId/member-candidates',
  requireWorkspaceRole('super_admin', 'manager'),
  validateQuery(memberCandidateSearchSchema),
  searchMemberCandidates,
);
router.patch(
  '/:workspaceId/members/:userId',
  requireWorkspaceRole('super_admin', 'manager'),
  validateBody(updateMemberSchema),
  updateMemberDetails,
);
router.post(
  '/:workspaceId/members',
  requireWorkspaceRole('super_admin', 'manager'),
  validateBody(addMemberSchema),
  addMember,
);
router.get('/:workspaceId/dashboard/summary', requireWorkspaceRole(), dashboardSummary);
router.use('/:workspaceId/at-risk', atRiskRoutes);
router.use('/:workspaceId/approval-delegations', approvalDelegationRoutes);
router.use('/:workspaceId/notifications', notificationRoutes);
router.use('/:workspaceId', performanceRoutes);
router.use('/:workspaceId/leave-requests', leaveRoutes);
router.use('/:workspaceId/projects', projectRoutes);
router.use('/:workspaceId/resource-requests', resourceRequestRoutes);
router.use('/:workspaceId/tasks', taskRoutes);
router.use('/:workspaceId/handovers', handoverRoutes);
router.use('/:workspaceId', capacityRoutes);
router.use('/:workspaceId', inventoryRoutes);

export default router;
