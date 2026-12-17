import mongoose from 'mongoose';

const responseSchema = new mongoose.Schema(
  {
    authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    message: { type: String, required: true, trim: true, maxlength: 1000, immutable: true },
    createdAt: { type: Date, default: Date.now, immutable: true },
  },
  { _id: false },
);

const performanceFeedbackSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    employeeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task', default: null, immutable: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null, immutable: true },
    category: {
      type: String,
      enum: ['recognition', 'coaching', 'concern'],
      required: true,
      immutable: true,
    },
    rating: { type: Number, min: 1, max: 5, required: true, immutable: true },
    evidence: { type: String, required: true, trim: true, maxlength: 1000, immutable: true },
    expectation: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
    impact: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
    nextAction: { type: String, required: true, trim: true, maxlength: 500, immutable: true },
    reviewAt: { type: Date, default: null, immutable: true },
    adminReason: { type: String, trim: true, maxlength: 500, default: null, immutable: true },
    responses: { type: [responseSchema], default: [] },
  },
  { timestamps: true, versionKey: false },
);

performanceFeedbackSchema.index({ workspaceId: 1, employeeId: 1, createdAt: -1 });
performanceFeedbackSchema.index({ workspaceId: 1, authorId: 1, createdAt: -1 });

export const PerformanceFeedback = mongoose.model('PerformanceFeedback', performanceFeedbackSchema);
