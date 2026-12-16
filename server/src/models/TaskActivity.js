import mongoose from 'mongoose';

const taskActivitySchema = new mongoose.Schema(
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
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    action: { type: String, required: true, maxlength: 80, immutable: true },
    changes: { type: mongoose.Schema.Types.Mixed, default: null, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

taskActivitySchema.index({ workspaceId: 1, taskId: 1, createdAt: -1 });

export const TaskActivity = mongoose.model('TaskActivity', taskActivitySchema);
