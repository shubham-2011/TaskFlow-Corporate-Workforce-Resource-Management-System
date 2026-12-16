import { Router } from 'express';
import {
  archiveProjectController,
  createProjectController,
  getProjectController,
  listProjectTasksController,
  listProjectsController,
  updateProjectController,
} from '../controllers/projectController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createProjectSchema,
  listProjectsQuerySchema,
  updateProjectSchema,
} from '../schemas/projectSchemas.js';
import { listTasksQuerySchema } from '../schemas/taskSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(listProjectsQuerySchema), listProjectsController);
router.post(
  '/',
  requireWorkspaceRole('super_admin', 'owner', 'manager'),
  validateBody(createProjectSchema),
  createProjectController,
);
router.get(
  '/:projectId/tasks',
  requireWorkspaceRole(),
  validateQuery(listTasksQuerySchema),
  listProjectTasksController,
);
router.get('/:projectId', requireWorkspaceRole(), getProjectController);
router.patch(
  '/:projectId',
  requireWorkspaceRole('super_admin', 'owner', 'manager'),
  validateBody(updateProjectSchema),
  updateProjectController,
);
router.delete('/:projectId', requireWorkspaceRole('super_admin', 'owner', 'manager'), archiveProjectController);

export default router;
