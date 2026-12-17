import mongoose from 'mongoose';

const taskHandoverSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    taskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      required: true,
      immutable: true,
    },
    assignmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TaskAssignment',
      default: null,
    },
    fromUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    toUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    completedWork: { type: String, trim: true, maxlength: 2000, default: '' },
    pendingWork: { type: String, trim: true, required: true, minlength: 2, maxlength: 2000 },
    blockers: { type: String, trim: true, maxlength: 2000, default: '' },
    nextAction: { type: String, trim: true, required: true, minlength: 2, maxlength: 1000 },
    riskLevel: { type: String, enum: ['standard', 'high'], default: 'standard' },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'clarification_requested'],
      default: 'pending',
      required: true,
    },
    clarificationNote: { type: String, trim: true, maxlength: 1000, default: '' },
    acknowledgedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    acknowledgedAt: { type: Date, default: null },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

taskHandoverSchema.index({ workspaceId: 1, taskId: 1, createdAt: -1 });
taskHandoverSchema.index({ workspaceId: 1, toUserId: 1, status: 1 });

export const TaskHandover = mongoose.model('TaskHandover', taskHandoverSchema);
