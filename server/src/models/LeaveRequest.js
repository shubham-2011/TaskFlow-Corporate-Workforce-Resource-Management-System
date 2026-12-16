import mongoose from 'mongoose';

const leaveRequestSchema = new mongoose.Schema(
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
    leaveType: {
      type: String,
      enum: ['annual', 'sick', 'casual', 'emergency', 'unpaid', 'work_from_home', 'half_day'],
      required: true,
    },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    halfDayPeriod: { type: String, enum: ['morning', 'afternoon'], default: null },
    reason: { type: String, maxlength: 2000, default: '', select: false },
    status: {
      type: String,
      enum: ['draft', 'pending', 'approved', 'rejected', 'cancelled'],
      default: 'draft',
      required: true,
    },
    approverId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decisionReason: { type: String, maxlength: 1000, default: '', select: false },
    submittedAt: { type: Date, default: null },
    approvedAt: { type: Date, default: null },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

leaveRequestSchema.index({ workspaceId: 1, employeeId: 1, status: 1, startDate: 1 });
leaveRequestSchema.index({ workspaceId: 1, approverId: 1, status: 1, submittedAt: -1 });

export const LeaveRequest = mongoose.model('LeaveRequest', leaveRequestSchema);
