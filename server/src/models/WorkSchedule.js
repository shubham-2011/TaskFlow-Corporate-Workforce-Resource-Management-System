import mongoose from 'mongoose';

const workScheduleSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    workingDays: {
      type: [Number],
      default: [1, 2, 3, 4, 5],
      validate: {
        validator: (days) => Array.isArray(days) && days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
        message: 'Working days must be UTC weekday numbers 0-6',
      },
    },
    hoursPerDay: { type: Number, min: 0, max: 24, required: true, default: 8 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
);

workScheduleSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export const WorkSchedule = mongoose.model('WorkSchedule', workScheduleSchema);
