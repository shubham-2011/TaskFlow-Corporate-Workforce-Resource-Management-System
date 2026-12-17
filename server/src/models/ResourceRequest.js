import mongoose from 'mongoose';

const resourceRequestSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    requesterId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    managerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    category: {
      type: String,
      enum: ['hardware', 'software', 'access', 'cloud', 'other'],
      required: true,
    },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    quantity: { type: Number, required: true, min: 1, max: 100 },
    businessJustification: { type: String, required: true, trim: true, maxlength: 2000 },
    neededBy: { type: Date, default: null },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null },
    requiresPurchase: { type: Boolean, default: false },
    estimatedCost: { type: Number, min: 0, max: 10000000, default: null },
    purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
    orderedAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: [
        'draft',
        'manager_review',
        'it_review',
        'finance_review',
        'needs_information',
        'rejected',
        'approved',
        'ordered',
        'fulfilled',
        'cancelled',
      ],
      default: 'draft',
      required: true,
    },
    resumeStage: { type: String, enum: ['manager_review', 'it_review', 'finance_review', null], default: null },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

resourceRequestSchema.index({ workspaceId: 1, requesterId: 1, status: 1, createdAt: -1 });
resourceRequestSchema.index({ workspaceId: 1, managerId: 1, status: 1, createdAt: -1 });
resourceRequestSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });

export const ResourceRequest = mongoose.model('ResourceRequest', resourceRequestSchema);
