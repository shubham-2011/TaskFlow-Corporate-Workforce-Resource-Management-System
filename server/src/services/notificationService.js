import mongoose from 'mongoose';
import { ApiError } from '../lib/ApiError.js';
import { Notification } from '../models/Notification.js';

function serializeNotification(notification) {
  return {
    _id: notification._id.toString(),
    type: notification.type,
    resourceType: notification.resourceType,
    resourceId: notification.resourceId.toString(),
    title: notification.title,
    message: notification.message,
    readAt: notification.readAt,
    createdAt: notification.createdAt,
  };
}

export async function listNotifications({ workspaceId, userId, limit = 50 }) {
  const notifications = await Notification.find({ workspaceId, recipientId: userId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(Math.min(limit, 100))
    .lean();
  return notifications.map(serializeNotification);
}

export async function markNotificationRead({ workspaceId, userId, notificationId }) {
  if (!mongoose.isValidObjectId(notificationId)) {
    throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification was not found');
  }
  const notification = await Notification.findOneAndUpdate(
    { _id: notificationId, workspaceId, recipientId: userId, readAt: null },
    { $set: { readAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (notification) return serializeNotification(notification);
  const alreadyRead = await Notification.findOne({
    _id: notificationId,
    workspaceId,
    recipientId: userId,
  }).lean();
  if (!alreadyRead) throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification was not found');
  return serializeNotification(alreadyRead);
}
