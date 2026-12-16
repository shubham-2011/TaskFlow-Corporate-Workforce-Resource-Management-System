import { z } from 'zod';

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value) => new Date(`${value}T00:00:00.000Z`))
  .refine((value) => !Number.isNaN(value.getTime()), 'Enter a valid calendar date');

export const createLeaveRequestSchema = z
  .object({
    leaveType: z.enum(['annual', 'sick', 'casual', 'emergency', 'unpaid', 'work_from_home', 'half_day']),
    startDate: dateOnly,
    endDate: dateOnly,
    reason: z.string().trim().max(2000).optional().default(''),
    halfDayPeriod: z.enum(['morning', 'afternoon']).optional(),
  })
  .refine(
    (request) =>
      request.endDate >= request.startDate &&
      (request.leaveType !== 'half_day' ||
        (request.endDate.getTime() === request.startDate.getTime() && request.halfDayPeriod)),
    {
      path: ['endDate'],
      message: 'Enter a valid date range and a half-day period when applicable',
    },
  )
  .refine((request) => request.leaveType === 'half_day' || !request.halfDayPeriod, {
    path: ['halfDayPeriod'],
    message: 'Half-day period is only valid for a half-day request',
  });

export const leaveDecisionSchema = z.object({
  reason: z.string().trim().max(1000).optional().default(''),
});

export const rejectLeaveSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});

export const listLeaveRequestsQuerySchema = z.object({
  status: z.enum(['draft', 'pending', 'approved', 'rejected', 'cancelled']).optional(),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});
