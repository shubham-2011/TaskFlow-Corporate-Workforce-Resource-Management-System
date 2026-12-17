import mongoose from 'mongoose';

const auditEventSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    targetId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      default: null,
    },
    action: { type: String, required: true, maxlength: 80 },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { versionKey: false },
);

auditEventSchema.index({ workspaceId: 1, createdAt: -1 });
auditEventSchema.index({ actorId: 1, createdAt: -1 });

export const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);
