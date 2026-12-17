import mongoose from 'mongoose';

const assetAssignmentSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    assetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Asset',
      required: true,
      immutable: true,
    },
    assigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    requestId: { type: mongoose.Schema.Types.ObjectId, ref: 'ResourceRequest', default: null },
    assignedAt: { type: Date, default: Date.now, immutable: true },
    returnedAt: { type: Date, default: null },
    returnCondition: { type: String, trim: true, maxlength: 500, default: '' },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: false, versionKey: false },
);

assetAssignmentSchema.index(
  { workspaceId: 1, assetId: 1 },
  { unique: true, partialFilterExpression: { returnedAt: null } },
);
assetAssignmentSchema.index({ workspaceId: 1, assigneeId: 1, returnedAt: 1 });

export const AssetAssignment = mongoose.model('AssetAssignment', assetAssignmentSchema);
