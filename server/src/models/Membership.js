import mongoose from 'mongoose';

export const WORKSPACE_ROLES = [
  'super_admin',
  'owner',
  'employee',
  'manager',
  'it_admin',
  'procurement',
  'finance',
];

const membershipSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    managerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    jobTitle: { type: String, trim: true, maxlength: 80, default: '' },
    revision: { type: Number, default: 0, min: 0 },
    approvalDelegationVersion: { type: Number, default: 0, min: 0 },
    role: { type: String, enum: WORKSPACE_ROLES, required: true, default: 'employee' },
    joinedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

membershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });
membershipSchema.index({ userId: 1, workspaceId: 1 });

export const Membership = mongoose.model('Membership', membershipSchema);
