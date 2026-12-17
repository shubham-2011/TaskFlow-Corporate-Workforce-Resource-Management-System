import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');

export const atRiskQuerySchema = z.object({
  riskType: z.enum(['overdue', 'due_soon', 'leave_overlap']).optional(),
  projectId: objectId.optional(),
  assigneeId: objectId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
