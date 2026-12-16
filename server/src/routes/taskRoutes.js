import { Router } from 'express';
import {
  archiveTaskController,
  createTaskController,
  getTaskActivityController,
  getTaskController,
  listTasksController,
  updateTaskAssigneeController,
  updateTaskController,
  updateTaskStatusController,
} from '../controllers/taskController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import {
  createTaskSchema,
  listTasksQuerySchema,
  taskAssigneeSchema,
  taskStatusSchema,
  updateTaskSchema,
} from '../schemas/taskSchemas.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), validateQuery(listTasksQuerySchema), listTasksController);
router.post('/', requireWorkspaceRole(), validateBody(createTaskSchema), createTaskController);
router.get('/:taskId/activity', requireWorkspaceRole(), getTaskActivityController);
router.get('/:taskId', requireWorkspaceRole(), getTaskController);
router.patch(
  '/:taskId/status',
  requireWorkspaceRole(),
  validateBody(taskStatusSchema),
  updateTaskStatusController,
);
router.patch(
  '/:taskId/assignee',
  requireWorkspaceRole('super_admin', 'owner', 'manager'),
  validateBody(taskAssigneeSchema),
  updateTaskAssigneeController,
);
router.patch(
  '/:taskId',
  requireWorkspaceRole(),
  validateBody(updateTaskSchema),
  updateTaskController,
);
router.delete('/:taskId', requireWorkspaceRole(), archiveTaskController);

export default router;
