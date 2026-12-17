import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');

export const createApprovalDelegationSchema = z.object({
  delegateId: objectId,
  scope: z.enum(['leave', 'resource_manager']),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
});
