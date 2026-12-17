import mongoose from 'mongoose';

const notificationOutboxSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, immutable: true },
    recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    sourceEventId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    type: { type: String, required: true, maxlength: 80, immutable: true },
    resourceType: { type: String, enum: ['resource_request', 'leave_request'], required: true, immutable: true },
    resourceId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    title: { type: String, required: true, maxlength: 120, immutable: true },
    message: { type: String, required: true, maxlength: 240, immutable: true },
    status: { type: String, enum: ['pending', 'processing', 'delivered'], default: 'pending', required: true },
    attempts: { type: Number, min: 0, default: 0 },
    availableAt: { type: Date, default: Date.now },
    leaseUntil: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    lastErrorCode: { type: String, maxlength: 80, default: '' },
  },
  { timestamps: true, versionKey: false },
);

notificationOutboxSchema.index(
  { workspaceId: 1, sourceEventId: 1, recipientId: 1 },
  { unique: true },
);
notificationOutboxSchema.index({ status: 1, availableAt: 1, createdAt: 1 });

export const NotificationOutbox = mongoose.model('NotificationOutbox', notificationOutboxSchema);
