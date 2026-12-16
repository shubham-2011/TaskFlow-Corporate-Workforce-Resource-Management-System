import { Router } from 'express';
import { dashboardSummary } from '../controllers/dashboardController.js';
import { addMember, listMembers, listWorkspaces } from '../controllers/workspaceController.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody } from '../middleware/validate.js';
import { addMemberSchema } from '../schemas/workspaceSchemas.js';
import leaveRoutes from './leaveRoutes.js';
import projectRoutes from './projectRoutes.js';
import taskRoutes from './taskRoutes.js';

const router = Router();

router.use(authenticate);
router.get('/', listWorkspaces);
router.get('/:workspaceId/members', requireWorkspaceRole(), listMembers);
router.post(
  '/:workspaceId/members',
  requireWorkspaceRole('super_admin'),
  validateBody(addMemberSchema),
  addMember,
);
router.get('/:workspaceId/dashboard/summary', requireWorkspaceRole(), dashboardSummary);
router.use('/:workspaceId/leave-requests', leaveRoutes);
router.use('/:workspaceId/projects', projectRoutes);
router.use('/:workspaceId/tasks', taskRoutes);

export default router;
