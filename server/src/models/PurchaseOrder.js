import mongoose from 'mongoose';

const purchaseOrderSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      immutable: true,
    },
    requestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ResourceRequest',
      required: true,
      immutable: true,
    },
    vendor: { type: String, required: true, trim: true, minlength: 2, maxlength: 160 },
    amount: { type: Number, required: true, min: 0, max: 10000000 },
    orderReference: { type: String, trim: true, maxlength: 120, default: '' },
    status: {
      type: String,
      enum: ['ordered', 'received', 'cancelled'],
      default: 'ordered',
      required: true,
    },
    orderedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    orderedAt: { type: Date, default: Date.now },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    receivedAt: { type: Date, default: null },
    version: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true, versionKey: false },
);

purchaseOrderSchema.index({ workspaceId: 1, requestId: 1 }, { unique: true });
purchaseOrderSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });

export const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);
