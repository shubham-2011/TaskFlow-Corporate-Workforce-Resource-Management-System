import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = Date.parse(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
  }, 'Invalid calendar date');

export const feedbackQuerySchema = z
  .object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine(({ from, to }) => {
    if (!from || !to) return true;
    const start = Date.parse(`${from}T00:00:00.000Z`);
    const end = Date.parse(`${to}T00:00:00.000Z`);
    return Number.isFinite(start) && Number.isFinite(end) && start <= end
      && end - start <= 365 * 24 * 60 * 60 * 1000;
  }, {
    message: 'Date range must be valid, ordered, and no longer than 365 days',
  });

export const createFeedbackSchema = z.object({
  category: z.enum(['recognition', 'coaching', 'concern']),
  rating: z.number().int().min(1).max(5),
  evidence: z.string().trim().min(10).max(1000),
  expectation: z.string().trim().min(2).max(500),
  impact: z.string().trim().min(2).max(500),
  nextAction: z.string().trim().min(2).max(500),
  reviewAt: z.string().datetime().optional().nullable(),
  taskId: objectId.optional().nullable(),
  projectId: objectId.optional().nullable(),
  reason: z.string().trim().min(10).max(500).optional(),
});

export const performanceQuerySchema = z
  .object({
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    memberId: objectId.optional(),
  })
  .refine(({ from, to }) => {
    if (!from || !to) return true;
    const start = Date.parse(`${from}T00:00:00.000Z`);
    const end = Date.parse(`${to}T00:00:00.000Z`);
    return Number.isFinite(start) && Number.isFinite(end) && start <= end
      && end - start <= 365 * 24 * 60 * 60 * 1000;
  }, {
    message: 'Date range must be valid, ordered, and no longer than 365 days',
  });

export const feedbackResponseSchema = z.object({
  message: z.string().trim().min(1).max(1000),
});
