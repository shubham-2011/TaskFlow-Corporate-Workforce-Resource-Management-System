import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value) => new Date(`${value}T00:00:00.000Z`))
  .refine((value) => !Number.isNaN(value.getTime()), 'Enter a valid calendar date');
const text = z.string().trim();
const includesSecret = (value) => (
  /(?:password|api[-_ ]?key|secret|access[-_ ]?token|credential)\s*[:=]\s*\S+/i.test(value)
);

const requestFields = {
  category: z.enum(['hardware', 'software', 'access', 'cloud', 'other']),
  description: text.min(3).max(500),
  quantity: z.coerce.number().int().min(1).max(100),
  businessJustification: text.min(5).max(2000),
  neededBy: dateOnly.optional().nullable(),
  projectId: objectId.optional().nullable(),
  taskId: objectId.optional().nullable(),
};

function rejectSecrets(data, context) {
  for (const field of ['description', 'businessJustification']) {
    if (includesSecret(data[field] ?? '')) {
      context.addIssue({
        code: 'custom',
        path: [field],
        message: 'Do not include passwords, API keys, tokens, or other credentials',
      });
    }
  }
}

export const createResourceRequestSchema = z
  .object(requestFields)
  .superRefine(rejectSecrets);

export const updateResourceRequestSchema = z
  .object({
    category: requestFields.category.optional(),
    description: requestFields.description.optional(),
    quantity: requestFields.quantity.optional(),
    businessJustification: requestFields.businessJustification.optional(),
    neededBy: requestFields.neededBy,
    projectId: requestFields.projectId,
    taskId: requestFields.taskId,
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  })
  .superRefine(rejectSecrets);

export const listResourceRequestsQuerySchema = z.object({
  status: z.enum([
    'draft',
    'manager_review',
    'it_review',
    'needs_information',
    'rejected',
    'approved',
    'fulfilled',
    'cancelled',
  ]).optional(),
  category: requestFields.category.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

export const resourceDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject', 'request_information']),
    comment: text.max(1000).optional().default(''),
  })
  .superRefine((data, context) => {
    if (['reject', 'request_information'].includes(data.decision) && !data.comment.trim()) {
      context.addIssue({
        code: 'custom',
        path: ['comment'],
        message: 'A comment is required for rejection or an information request',
      });
    }
    if (includesSecret(data.comment)) {
      context.addIssue({
        code: 'custom',
        path: ['comment'],
        message: 'Do not include passwords, API keys, tokens, or other credentials',
      });
    }
  });

export const resourceFulfillmentSchema = z
  .object({ details: text.max(1000).optional().default('') })
  .superRefine((data, context) => {
    if (includesSecret(data.details)) {
      context.addIssue({
        code: 'custom',
        path: ['details'],
        message: 'Do not include passwords, API keys, tokens, or other credentials',
      });
    }
  });
