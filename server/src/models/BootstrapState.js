import mongoose from 'mongoose';

const bootstrapStateSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false },
);

export const BootstrapState = mongoose.model('BootstrapState', bootstrapStateSchema);
