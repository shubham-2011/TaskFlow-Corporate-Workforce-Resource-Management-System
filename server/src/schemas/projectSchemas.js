import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');
const date = z.coerce.date();

export const listProjectsQuerySchema = z.object({
  status: z.enum(['active', 'archived']).optional().default('active'),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  sortBy: z.enum(['name', 'updatedAt', 'dueDate']).optional().default('updatedAt'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

export const createProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).optional().default(''),
    managerId: objectId.optional(),
    memberIds: z.array(objectId).max(100).optional().default([]),
    startDate: date.optional(),
    dueDate: date.optional(),
  })
  .refine(
    (project) =>
      !project.startDate || !project.dueDate || project.dueDate >= project.startDate,
    { path: ['dueDate'], message: 'Due date must be on or after the start date' },
  );

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(2000).optional(),
    managerId: objectId.optional(),
    memberIds: z.array(objectId).max(100).optional(),
    status: z.enum(['active', 'archived']).optional(),
    startDate: date.nullable().optional(),
    dueDate: date.nullable().optional(),
  })
  .refine((project) => Object.keys(project).length > 0, {
    message: 'At least one field is required',
  });
