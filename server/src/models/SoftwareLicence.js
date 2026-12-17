import mongoose from 'mongoose';

const softwareLicenceSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    vendor: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    totalSeats: { type: Number, required: true, min: 1, max: 100000 },
    availableSeats: { type: Number, required: true, min: 0, max: 100000 },
    renewalDate: { type: Date, default: null },
    notes: { type: String, trim: true, maxlength: 1000, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

softwareLicenceSchema.index({ workspaceId: 1, name: 1, vendor: 1 }, { unique: true });

export const SoftwareLicence = mongoose.model('SoftwareLicence', softwareLicenceSchema);
