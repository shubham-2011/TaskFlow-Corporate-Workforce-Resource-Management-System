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
import {
  addMemberSchema,
  memberCandidateSearchSchema,
  updateMemberSchema,
} from '../schemas/workspaceSchemas.js';
import leaveRoutes from './leaveRoutes.js';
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
router.use('/:workspaceId', performanceRoutes);
router.use('/:workspaceId/leave-requests', leaveRoutes);
router.use('/:workspaceId/projects', projectRoutes);
router.use('/:workspaceId/resource-requests', resourceRequestRoutes);
router.use('/:workspaceId/tasks', taskRoutes);

export default router;
