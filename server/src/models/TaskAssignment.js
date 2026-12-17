import mongoose from 'mongoose';

const taskAssignmentSchema = new mongoose.Schema(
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
    priorAssigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    assigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      immutable: true,
    },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    reason: { type: String, trim: true, maxlength: 500, default: '', immutable: true },
    taskVersion: { type: Number, required: true, min: 0, immutable: true },
    status: {
      type: String,
      enum: ['active', 'ended'],
      required: true,
      default: 'active',
    },
    startedAt: { type: Date, default: Date.now, immutable: true },
    endedAt: { type: Date, default: null },
    handoverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TaskHandover',
      default: null,
    },
  },
  { timestamps: false, versionKey: false },
);

taskAssignmentSchema.index(
  { workspaceId: 1, taskId: 1 },
  { unique: true, partialFilterExpression: { status: 'active' } },
);
taskAssignmentSchema.index({ workspaceId: 1, taskId: 1, startedAt: -1 });
taskAssignmentSchema.index({ workspaceId: 1, assigneeId: 1, startedAt: -1 });
taskAssignmentSchema.index({ workspaceId: 1, priorAssigneeId: 1, startedAt: -1 });

export const TaskAssignment = mongoose.model('TaskAssignment', taskAssignmentSchema);
