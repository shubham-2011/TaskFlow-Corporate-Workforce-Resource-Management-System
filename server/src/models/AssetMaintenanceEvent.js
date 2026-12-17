import mongoose from 'mongoose';

const assetMaintenanceEventSchema = new mongoose.Schema(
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
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    fromStatus: { type: String, enum: ['available', 'assigned', 'maintenance'], required: true, immutable: true },
    toStatus: { type: String, enum: ['available', 'maintenance', 'retired'], required: true, immutable: true },
    note: { type: String, trim: true, maxlength: 500, default: '', immutable: true },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { versionKey: false },
);

assetMaintenanceEventSchema.index({ workspaceId: 1, assetId: 1, createdAt: -1 });

export const AssetMaintenanceEvent = mongoose.model(
  'AssetMaintenanceEvent',
  assetMaintenanceEventSchema,
);
