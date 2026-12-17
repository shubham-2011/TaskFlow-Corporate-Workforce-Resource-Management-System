import { z } from 'zod';
import { WORKSPACE_ROLES } from '../models/Membership.js';

export const addMemberSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  role: z.enum(WORKSPACE_ROLES.filter((role) => role !== 'super_admin')).default('employee'),
  managerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  jobTitle: z.string().trim().max(80).optional().default(''),
});

export const updateMemberSchema = z
  .object({
    role: z.enum(WORKSPACE_ROLES.filter((role) => role !== 'super_admin')).optional(),
    managerId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional(),
    jobTitle: z.string().trim().max(80).optional(),
  })
  .refine((member) => Object.keys(member).length > 0, {
    message: 'At least one member field is required',
  });

export const memberCandidateSearchSchema = z.object({
  search: z.string().trim().min(2).max(100),
});
