import { Router } from 'express';
import {
  listNotificationsController,
  markNotificationReadController,
} from '../controllers/notificationController.js';
import { requireWorkspaceRole } from '../middleware/requireWorkspaceRole.js';

const router = Router({ mergeParams: true });

router.get('/', requireWorkspaceRole(), listNotificationsController);
router.post('/:notificationId/read', requireWorkspaceRole(), markNotificationReadController);

export default router;
