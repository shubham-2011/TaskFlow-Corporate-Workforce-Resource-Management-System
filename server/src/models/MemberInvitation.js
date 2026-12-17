import mongoose from 'mongoose';
import { WORKSPACE_ROLES } from './Membership.js';

const memberInvitationSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    role: {
      type: String,
      enum: WORKSPACE_ROLES.filter((role) => role !== 'super_admin'),
      required: true,
    },
    managerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    jobTitle: { type: String, trim: true, maxlength: 80, default: '' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'revoked'],
      default: 'pending',
      required: true,
    },
    acceptedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

memberInvitationSchema.index(
  { workspaceId: 1, email: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
memberInvitationSchema.index(
  { tokenHash: 1 },
  { unique: true, partialFilterExpression: { tokenHash: { $type: 'string' } } },
);
memberInvitationSchema.index({ workspaceId: 1, status: 1, expiresAt: 1 });

export const MemberInvitation = mongoose.model('MemberInvitation', memberInvitationSchema);
