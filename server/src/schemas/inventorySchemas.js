import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Expected a valid ID');
const text = z.string().trim();

export const createAssetSchema = z.object({
  assetTag: text.min(2).max(60),
  serialNumber: text.max(100).nullable().optional().default(null),
  name: text.min(2).max(160),
  category: z.enum(['hardware', 'software', 'access', 'cloud', 'other']).optional().default('hardware'),
  notes: text.max(1000).optional().default(''),
});

export const updateAssetSchema = z
  .object({
    name: text.min(2).max(160).optional(),
    status: z.enum(['available', 'maintenance', 'retired']).optional(),
    notes: text.max(1000).optional(),
    maintenanceNote: text.max(500).optional(),
  })
  .refine((data) => data.maintenanceNote === undefined || data.status !== undefined, {
    path: ['maintenanceNote'],
    message: 'A maintenance note must accompany a status change',
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

export const assignAssetSchema = z.object({
  assigneeId: objectId,
  requestId: objectId.nullable().optional().default(null),
  notes: text.max(500).optional().default(''),
});

export const returnAssetSchema = z.object({
  nextStatus: z.enum(['available', 'maintenance', 'retired']).optional().default('available'),
  returnCondition: text.max(500).optional().default(''),
});

export const createLicenceSchema = z.object({
  name: text.min(2).max(160),
  vendor: text.min(2).max(120),
  totalSeats: z.coerce.number().int().min(1).max(100000),
  renewalDate: z.coerce.date().nullable().optional().default(null),
  notes: text.max(1000).optional().default(''),
});

export const assignLicenceSchema = z.object({
  assigneeId: objectId,
  requestId: objectId.nullable().optional().default(null),
  notes: text.max(500).optional().default(''),
});
