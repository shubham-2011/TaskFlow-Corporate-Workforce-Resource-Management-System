import mongoose from 'mongoose';

const skillEntrySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, lowercase: true, maxlength: 60 },
    level: { type: Number, min: 1, max: 5, default: 3 },
    verified: { type: Boolean, default: false },
  },
  { _id: false },
);

const employeeSkillSchema = new mongoose.Schema(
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
      required: true,
      immutable: true,
    },
    skills: { type: [skillEntrySchema], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
);

employeeSkillSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export const EmployeeSkill = mongoose.model('EmployeeSkill', employeeSkillSchema);
