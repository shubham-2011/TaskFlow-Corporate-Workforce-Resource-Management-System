import { z } from 'zod';
import { handoverPayloadFields } from './handoverSchemas.js';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');
const date = z.coerce.date();

export const listTasksQuerySchema = z.object({
  projectId: objectId.optional(),
  status: z.enum(['todo', 'in_progress', 'completed']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
  assigneeId: objectId.optional(),
  dueBefore: date.optional(),
  dueAfter: date.optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  sortBy: z
    .enum(['createdAt', 'updatedAt', 'dueDate', 'priority', 'title'])
    .optional()
    .default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

const skillTag = z.string().trim().toLowerCase().min(1).max(60);

export const createTaskSchema = z.object({
  projectId: objectId.nullable().optional().default(null),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).optional().default(''),
  status: z.enum(['todo', 'in_progress', 'completed']).optional().default('todo'),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional().default('medium'),
  assigneeId: objectId.nullable().optional().default(null),
  dueDate: date.nullable().optional().default(null),
  estimateHours: z.coerce.number().min(0).max(1000).nullable().optional().default(null),
  remainingEstimateHours: z.coerce.number().min(0).max(1000).nullable().optional().default(null),
  requiredSkills: z.array(skillTag).max(20).optional().default([]),
  isBlocked: z.boolean().optional().default(false),
  blockerReason: z.string().trim().max(500).optional().default(''),
});

export const updateTaskSchema = z
  .object({
    projectId: objectId.nullable().optional(),
    title: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().max(5000).optional(),
    status: z.enum(['todo', 'in_progress', 'completed']).optional(),
    priority: z.enum(['low', 'medium', 'high', 'critical']).optional(),
    assigneeId: objectId.nullable().optional(),
    dueDate: date.nullable().optional(),
    estimateHours: z.coerce.number().min(0).max(1000).nullable().optional(),
    remainingEstimateHours: z.coerce.number().min(0).max(1000).nullable().optional(),
    requiredSkills: z.array(skillTag).max(20).optional(),
    isBlocked: z.boolean().optional(),
    blockerReason: z.string().trim().max(500).optional(),
  })
  .refine((task) => Object.keys(task).length > 0, {
    message: 'At least one field is required',
  });

export const taskStatusSchema = z.object({
  status: z.enum(['todo', 'in_progress', 'completed']),
});

export const taskAssigneeSchema = z.object({
  assigneeId: objectId.nullable(),
  reason: z.string().trim().max(500).optional().default(''),
  requireHandover: z.boolean().optional().default(false),
  handover: z.object(handoverPayloadFields).optional(),
});
