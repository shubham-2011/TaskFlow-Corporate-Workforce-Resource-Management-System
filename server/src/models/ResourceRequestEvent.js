import mongoose from 'mongoose';

const resourceRequestEventSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Workspace', required: true },
    requestId: { type: mongoose.Schema.Types.ObjectId, ref: 'ResourceRequest', required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    delegatedFromId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
    delegationId: { type: mongoose.Schema.Types.ObjectId, ref: 'ApprovalDelegation', default: null, immutable: true },
    actorRole: { type: String, required: true },
    action: {
      type: String,
      enum: [
        'created',
        'updated',
        'submitted',
        'approved',
        'rejected',
        'information_requested',
        'information_submitted',
        'cancelled',
        'ordered',
        'received',
        'fulfilled',
      ],
      required: true,
    },
    stage: {
      type: String,
      enum: ['manager_review', 'it_review', 'finance_review', null],
      default: null,
    },
    isOverride: { type: Boolean, default: false },
    comment: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { timestamps: true, versionKey: false },
);

resourceRequestEventSchema.index({ workspaceId: 1, requestId: 1, createdAt: 1 });

export const ResourceRequestEvent = mongoose.model('ResourceRequestEvent', resourceRequestEventSchema);
