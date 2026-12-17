import mongoose from 'mongoose';

const taskSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
    title: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 5000, default: '' },
    status: {
      type: String,
      enum: ['todo', 'in_progress', 'completed'],
      default: 'todo',
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
    },
    assigneeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    dueDate: { type: Date, default: null },
    estimateHours: { type: Number, min: 0, max: 1000, default: null },
    remainingEstimateHours: { type: Number, min: 0, max: 1000, default: null },
    requiredSkills: { type: [String], default: [] },
    isBlocked: { type: Boolean, default: false },
    blockerReason: { type: String, trim: true, maxlength: 500, default: '' },
    completedAt: { type: Date, default: null },
    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: 'version' },
);

taskSchema.index({ workspaceId: 1, status: 1, dueDate: 1 });
taskSchema.index({ workspaceId: 1, assigneeId: 1, dueDate: 1 });
taskSchema.index({ workspaceId: 1, projectId: 1, status: 1 });

export const Task = mongoose.model('Task', taskSchema);
