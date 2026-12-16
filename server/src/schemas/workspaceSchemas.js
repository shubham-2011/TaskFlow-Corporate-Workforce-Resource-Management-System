import { z } from 'zod';
import { WORKSPACE_ROLES } from '../models/Membership.js';

export const addMemberSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  role: z.enum(WORKSPACE_ROLES.filter((role) => role !== 'super_admin')).default('employee'),
  managerId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
});
