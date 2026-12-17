import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((value) => new Date(`${value}T00:00:00.000Z`))
  .refine((value) => !Number.isNaN(value.getTime()), 'Enter a valid calendar date');

export const upsertScheduleSchema = z.object({
  userId: objectId.nullable().optional().default(null),
  workingDays: z.array(z.number().int().min(0).max(6)).min(0).max(7),
  hoursPerDay: z.coerce.number().min(0).max(24),
});

export const createHolidaySchema = z.object({
  date: dateOnly,
  name: z.string().trim().min(2).max(120),
});

export const upsertSkillsSchema = z.object({
  skills: z
    .array(
      z.object({
        name: z.string().trim().toLowerCase().min(1).max(60),
        level: z.coerce.number().int().min(1).max(5).optional().default(3),
        verified: z.boolean().optional().default(false),
      }),
    )
    .max(50),
});

export const workloadQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine(({ from, to }) => {
    if (!from || !to) return true;
    const start = Date.parse(`${from}T00:00:00.000Z`);
    const end = Date.parse(`${to}T00:00:00.000Z`);
    return Number.isFinite(start) && Number.isFinite(end) && start <= end
      && end - start <= 90 * 24 * 60 * 60 * 1000;
  }, {
    message: 'Workload window must be valid and no longer than 90 days',
  });
