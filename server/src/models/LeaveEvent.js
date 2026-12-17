import mongoose from 'mongoose';

const leaveEventSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    leaveRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LeaveRequest',
      required: true,
      immutable: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    delegatedFromId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    delegationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ApprovalDelegation',
      default: null,
      immutable: true,
    },
    action: {
      type: String,
      enum: ['created', 'submitted', 'approved', 'rejected', 'cancelled'],
      required: true,
      immutable: true,
    },
    details: { type: String, maxlength: 1000, default: '', immutable: true, select: false },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { versionKey: false },
);

leaveEventSchema.index({ workspaceId: 1, leaveRequestId: 1, createdAt: -1 });

export const LeaveEvent = mongoose.model('LeaveEvent', leaveEventSchema);
