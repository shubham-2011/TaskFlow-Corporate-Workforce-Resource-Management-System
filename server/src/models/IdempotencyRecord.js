import mongoose from 'mongoose';

const idempotencyRecordSchema = new mongoose.Schema(
  {
    workspaceId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    scope: { type: String, required: true, maxlength: 300, immutable: true },
    key: { type: String, required: true, maxlength: 128, immutable: true },
    requestHash: { type: String, required: true, minlength: 64, maxlength: 64, immutable: true },
    status: { type: String, enum: ['processing', 'completed'], default: 'processing', required: true },
    responseStatus: { type: Number, default: null },
    responseBody: { type: mongoose.Schema.Types.Mixed, default: null },
    responseHeaders: { type: mongoose.Schema.Types.Mixed, default: {} },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
);

idempotencyRecordSchema.index(
  { workspaceId: 1, actorId: 1, scope: 1, key: 1 },
  { unique: true },
);
idempotencyRecordSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const IdempotencyRecord = mongoose.model('IdempotencyRecord', idempotencyRecordSchema);
