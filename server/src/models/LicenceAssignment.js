import mongoose from 'mongoose';

const licenceAssignmentSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    licenceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SoftwareLicence',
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
    revokedAt: { type: Date, default: null },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: false, versionKey: false },
);

licenceAssignmentSchema.index(
  { workspaceId: 1, licenceId: 1, assigneeId: 1 },
  { unique: true, partialFilterExpression: { revokedAt: null } },
);

export const LicenceAssignment = mongoose.model('LicenceAssignment', licenceAssignmentSchema);
