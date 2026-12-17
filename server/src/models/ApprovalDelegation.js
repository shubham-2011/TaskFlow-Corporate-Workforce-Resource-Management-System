import mongoose from 'mongoose';

const approvalDelegationSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true, immutable: true },
    delegatorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    delegateId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    scope: {
      type: String,
      enum: ['leave', 'resource_manager'],
      required: true,
      immutable: true,
    },
    startsAt: { type: Date, required: true, immutable: true },
    endsAt: { type: Date, required: true, immutable: true },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    usageCount: { type: Number, min: 0, default: 0 },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

approvalDelegationSchema.index({ workspaceId: 1, delegatorId: 1, scope: 1, startsAt: 1, endsAt: 1 });
approvalDelegationSchema.index({ workspaceId: 1, delegateId: 1, scope: 1, startsAt: 1, endsAt: 1 });

export const ApprovalDelegation = mongoose.model('ApprovalDelegation', approvalDelegationSchema);
