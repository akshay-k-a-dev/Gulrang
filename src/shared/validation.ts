import { z } from 'zod';

export const uuidSchema = z.string().uuid('Must be a valid UUID');

export const studentYearSchema = z.enum(['year_1', 'year_2', 'year_3', 'pg_1', 'pg_2']);
export const studentGenderSchema = z.enum(['male', 'female', 'other', 'unspecified']);
export const participationTypeSchema = z.enum(['individual', 'group']);
export const stageTypeSchema = z.enum(['onstage', 'offstage']);
export const eventStatusSchema = z.enum(['scheduled', 'ongoing', 'delayed', 'completed', 'cancelled']);
export const announcementTypeSchema = z.enum(['general', 'delay', 'rescheduled', 'results', 'important', 'notice']);
export const adminRoleSchema = z.enum(['super_admin', 'admin', 'results_manager', 'schedule_manager']);
export const leaderboardFilterSchema = z.enum(['overall', 'sargapradipa', 'kalapratibha', 'kalathilakam']);
export const recallReasonCodeSchema = z.enum([
  'incorrect_winner_information',
  'ineligible_participant',
  'wrong_event_or_category',
  'scoring_or_tabulation_error',
  'duplicate_entry_published',
  'administrative_review',
  'other',
]);

export const departmentCreateSchema = z.object({
  code: z.string().trim().min(2).max(16).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  displayOrder: z.number().int().min(0).max(999).default(0),
});

export const departmentUpdateSchema = departmentCreateSchema.partial();

export const statusToggleSchema = z.object({
  isActive: z.boolean(),
});

export const studentCreateSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  studentCode: z.string().trim().max(64).optional().nullable(),
  departmentId: uuidSchema,
  year: studentYearSchema,
  gender: studentGenderSchema.default('unspecified'),
});

export const studentUpdateSchema = studentCreateSchema.partial();

export const eventCreateSchema = z.object({
  code: z.string().trim().min(2).max(32).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  participationType: participationTypeSchema,
  stageType: stageTypeSchema,
  description: z.string().trim().max(1000).optional().nullable(),
});

export const eventUpdateSchema = eventCreateSchema.partial();

export const entryCreateSchema = z.object({
  entryLabel: z.string().trim().max(120).optional().nullable(),
  departmentId: uuidSchema,
  memberStudentIds: z.array(uuidSchema).min(1, 'At least one student is required').max(30),
});

export const entryUpdateSchema = z.object({
  entryLabel: z.string().trim().max(120).optional().nullable(),
  departmentId: uuidSchema.optional(),
});

export const entryMembersReplaceSchema = z.object({
  memberStudentIds: z.array(uuidSchema).min(1, 'At least one student is required').max(30),
});

export const resultWinnerInputSchema = z.object({
  position: z.number().int().refine((v): v is 1 | 2 | 3 => v === 1 || v === 2 || v === 3, {
    message: 'Position must be 1, 2, or 3',
  }),
  entryId: uuidSchema,
});

export const resultRevisionCreateSchema = z.object({
  notes: z.string().trim().max(1000).optional().nullable(),
  winners: z.array(resultWinnerInputSchema).max(60).optional(),
});

export const resultRevisionUpdateSchema = z.object({
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const resultWinnersReplaceSchema = z.object({
  winners: z.array(resultWinnerInputSchema).max(60),
});

export const recallSchema = z.object({
  reasonCode: recallReasonCodeSchema,
  justification: z.string().trim().min(5, 'Provide a clear justification (at least 5 characters)').max(1000),
  confirmation: z.literal(true, { message: 'Explicit confirmation is required' }),
});

export const penaltyCreateSchema = z.object({
  points: z.number().finite().positive('Penalty points must be greater than 0').max(500),
  remarks: z.string().trim().min(5, 'Remarks are mandatory').max(1000),
});

export const penaltyReverseSchema = z.object({
  correctionReason: z.string().trim().min(5, 'Correction reason is mandatory').max(1000),
});

const timeRegex = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const scheduleCreateSchema = z.object({
  eventId: uuidSchema.optional().nullable(),
  title: z.string().trim().min(2).max(160),
  eventDate: z.string().regex(dateRegex, 'Date must be YYYY-MM-DD'),
  startTime: z.string().regex(timeRegex, 'Time must be HH:mm or HH:mm:ss').optional().nullable(),
  endTime: z.string().regex(timeRegex, 'Time must be HH:mm or HH:mm:ss').optional().nullable(),
  venue: z.string().trim().max(160).optional().nullable(),
  status: eventStatusSchema.default('scheduled'),
  adminNote: z.string().trim().max(500).optional().nullable(),
  displayOrder: z.number().int().min(0).max(9999).default(0),
});

export const scheduleUpdateSchema = scheduleCreateSchema.partial();

export const scheduleStatusSchema = z.object({
  status: eventStatusSchema,
  adminNote: z.string().trim().max(500).optional().nullable(),
});

export const announcementCreateSchema = z.object({
  title: z.string().trim().min(2).max(200),
  body: z.string().trim().min(3).max(3000),
  type: announcementTypeSchema.default('general'),
  relatedEventId: uuidSchema.optional().nullable(),
  priority: z.number().int().min(0).max(100).default(0),
  expiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const announcementUpdateSchema = announcementCreateSchema.partial();

export const posterFieldConfigSchema = z.object({
  x: z.number().finite().min(0).max(10000),
  y: z.number().finite().min(0).max(10000),
  maxWidth: z.number().finite().min(100).max(10000),
  fontFamily: z.string().trim().min(1).max(80),
  fontSize: z.number().finite().min(10).max(300),
  fontWeight: z.string().trim().max(20).optional(),
  lineHeight: z.number().finite().min(0.8).max(3).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Must be a 6-digit hex color'),
  align: z.enum(['left', 'center', 'right']),
});

export const posterLayoutConfigSchema = z.object({
  canvas: z.object({
    width: z.number().int().min(400).max(6000),
    height: z.number().int().min(400).max(8000),
  }),
  fields: z.object({
    festivalTitle: posterFieldConfigSchema,
    eventTitle: posterFieldConfigSchema,
    eventMeta: posterFieldConfigSchema,
    winnerNames: posterFieldConfigSchema,
    footerDate: posterFieldConfigSchema,
  }),
});

export const templateCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  storagePath: z.string().trim().min(1).max(300),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  imageWidth: z.number().int().min(400).max(6000).default(1500),
  imageHeight: z.number().int().min(400).max(8000).default(2000),
  layoutConfig: posterLayoutConfigSchema,
  activate: z.boolean().optional(),
});

export const templateUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  layoutConfig: posterLayoutConfigSchema.optional(),
});

export const eventsImportRowSchema = z.object({
  sourceId: z.string().trim().min(1).max(64),
  code: z.string().trim().min(2).max(32).optional().nullable(),
  name: z.string().trim().min(2).max(160),
  participationType: participationTypeSchema,
  stageType: stageTypeSchema,
  description: z.string().trim().max(1000).optional().nullable(),
});

export const eventsImportPayloadSchema = z.object({
  events: z.array(eventsImportRowSchema).min(1).max(500),
  updateExisting: z.boolean().default(false),
});

export const scheduleImportRowSchema = z.object({
  sourceId: z.string().trim().min(1).max(64),
  eventCode: z.string().trim().max(32).optional().nullable(),
  title: z.string().trim().min(2).max(160),
  eventDate: z.string().regex(dateRegex, 'Date must be YYYY-MM-DD'),
  startTime: z.string().regex(timeRegex, 'Time must be HH:mm or HH:mm:ss').optional().nullable(),
  endTime: z.string().regex(timeRegex, 'Time must be HH:mm or HH:mm:ss').optional().nullable(),
  venue: z.string().trim().max(160).optional().nullable(),
  status: eventStatusSchema.optional().default('scheduled'),
  displayOrder: z.number().int().min(0).max(9999).optional().default(0),
});

export const scheduleImportPayloadSchema = z.object({
  schedule: z.array(scheduleImportRowSchema).min(1).max(500),
  updateExisting: z.boolean().default(false),
});

export const adminCreateSchema = z.object({
  email: z.string().email().max(200),
  displayName: z.string().trim().min(2).max(120),
  role: adminRoleSchema,
});

export const adminUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  role: adminRoleSchema.optional(),
  isActive: z.boolean().optional(),
});

export const previewClaimSchema = z.object({
  displayName: z.string().trim().min(2).max(100).default('Festival Administrator'),
  passcode: z.string().min(8, 'Passcode must be at least 8 characters').max(128),
});

export const previewLoginSchema = z.object({
  passcode: z.string().min(1).max(128),
});
