import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');

export const handoverPayloadFields = {
  reason: z.string().trim().max(500).optional().default(''),
  completedWork: z.string().trim().max(2000).optional().default(''),
  pendingWork: z.string().trim().min(2).max(2000),
  blockers: z.string().trim().max(2000).optional().default(''),
  nextAction: z.string().trim().min(2).max(1000),
  riskLevel: z.enum(['standard', 'high']).optional().default('standard'),
};

export const createHandoverSchema = z.object({
  toUserId: objectId,
  ...handoverPayloadFields,
});

export const updateHandoverSchema = z
  .object({
    completedWork: handoverPayloadFields.completedWork.optional(),
    pendingWork: handoverPayloadFields.pendingWork.optional(),
    blockers: handoverPayloadFields.blockers.optional(),
    nextAction: handoverPayloadFields.nextAction.optional(),
    riskLevel: handoverPayloadFields.riskLevel.optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

export const clarifyHandoverSchema = z.object({
  note: z.string().trim().min(2).max(1000),
});
