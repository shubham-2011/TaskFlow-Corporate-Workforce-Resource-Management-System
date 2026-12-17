import mongoose from 'mongoose';

const assetSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    assetTag: { type: String, required: true, trim: true, uppercase: true, minlength: 2, maxlength: 60 },
    serialNumber: { type: String, trim: true, maxlength: 100, default: null },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    category: {
      type: String,
      enum: ['hardware', 'software', 'access', 'cloud', 'other'],
      default: 'hardware',
      required: true,
    },
    status: {
      type: String,
      enum: ['available', 'assigned', 'maintenance', 'retired'],
      default: 'available',
      required: true,
    },
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

assetSchema.index({ workspaceId: 1, assetTag: 1 }, { unique: true });
assetSchema.index(
  { workspaceId: 1, serialNumber: 1 },
  { unique: true, partialFilterExpression: { serialNumber: { $type: 'string' } } },
);
assetSchema.index({ workspaceId: 1, category: 1, status: 1 });

export const Asset = mongoose.model('Asset', assetSchema);
