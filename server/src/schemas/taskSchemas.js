import { z } from 'zod';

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

export const createTaskSchema = z.object({
  projectId: objectId.nullable().optional().default(null),
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(5000).optional().default(''),
  status: z.enum(['todo', 'in_progress', 'completed']).optional().default('todo'),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional().default('medium'),
  assigneeId: objectId.nullable().optional().default(null),
  dueDate: date.nullable().optional().default(null),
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
  })
  .refine((task) => Object.keys(task).length > 0, {
    message: 'At least one field is required',
  });

export const taskStatusSchema = z.object({
  status: z.enum(['todo', 'in_progress', 'completed']),
});

export const taskAssigneeSchema = z.object({
  assigneeId: objectId.nullable(),
});
