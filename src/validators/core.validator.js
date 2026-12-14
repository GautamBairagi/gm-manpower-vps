import { z } from 'zod';

export const departmentSchema = z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  head: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  color: z.string().optional(),
  status: z.string().optional(),
});

export const locationSchema = z.object({
  name: z.string().min(1),
  code: z.string().min(1),
  head: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  state: z.string().optional().nullable(),
  country: z.string().optional().nullable(),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  geofenceRadiusMeters: z.number().int().min(50).max(100000).optional(),
  color: z.string().optional(),
  status: z.string().optional(),
  description: z.string().optional().nullable(),
});

export const leaveRequestSchema = z.object({
  leaveType: z.string().min(1),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  totalDays: z.number().positive().optional(),
  reason: z.string().optional().nullable(),
  attachment: z.union([
    z.string(),
    z.object({
      url: z.string().optional().nullable(),
      name: z.string().optional().nullable(),
      size: z.string().optional().nullable(),
    }),
  ]).optional().nullable(),
});
