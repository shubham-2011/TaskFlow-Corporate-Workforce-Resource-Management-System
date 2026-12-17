import { listNotifications, markNotificationRead } from '../services/notificationService.js';

export async function listNotificationsController(req, res, next) {
  try {
    const data = await listNotifications({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}

export async function markNotificationReadController(req, res, next) {
  try {
    const data = await markNotificationRead({
      workspaceId: req.params.workspaceId,
      userId: req.auth.userId,
      notificationId: req.params.notificationId,
    });
    return res.json({ data });
  } catch (error) {
    return next(error);
  }
}
