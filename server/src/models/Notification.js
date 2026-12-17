import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, immutable: true },
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    outboxId: { type: mongoose.Schema.Types.ObjectId, ref: 'NotificationOutbox', required: true, immutable: true },
    type: { type: String, required: true, maxlength: 80, immutable: true },
    resourceType: { type: String, enum: ['resource_request', 'leave_request'], required: true, immutable: true },
    resourceId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    title: { type: String, required: true, maxlength: 120, immutable: true },
    message: { type: String, required: true, maxlength: 240, immutable: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

notificationSchema.index({ outboxId: 1 }, { unique: true });
notificationSchema.index({ workspaceId: 1, recipientId: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
