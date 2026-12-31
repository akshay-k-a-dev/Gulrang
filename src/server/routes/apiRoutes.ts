import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  escapeCsvCell,
  GROUP_SCORING,
  INDIVIDUAL_SCORING,
  LEADERBOARD_FILTERS,
  RECALL_REASONS,
  STUDENT_GENDER_LABELS,
  STUDENT_YEAR_LABELS,
} from '../../shared/scoring.ts';
import type { FestivalMeta, StudentGender, StudentYear } from '../../shared/types.ts';
import {
  adminCreateSchema,
  adminUpdateSchema,
  announcementCreateSchema,
  announcementUpdateSchema,
  departmentCreateSchema,
  departmentUpdateSchema,
  entryCreateSchema,
  entryMembersReplaceSchema,
  entryUpdateSchema,
  eventCreateSchema,
  eventsImportPayloadSchema,
  eventUpdateSchema,
  leaderboardFilterSchema,
  penaltyCreateSchema,
  penaltyReverseSchema,
  previewClaimSchema,
  previewLoginSchema,
  recallSchema,
  resultRevisionCreateSchema,
  resultRevisionUpdateSchema,
  resultWinnerInputSchema,
  resultWinnersReplaceSchema,
  scheduleCreateSchema,
  scheduleImportPayloadSchema,
  scheduleStatusSchema,
  scheduleUpdateSchema,
  statusToggleSchema,
  studentCreateSchema,
  studentGenderSchema,
  studentUpdateSchema,
  studentYearSchema,
  templateCreateSchema,
  templateUpdateSchema,
  uuidSchema,
} from '../../shared/validation.ts';
import {
  authenticateAdmin,
  claimPreviewAdmin,
  getAuthMode,
  hasCapability,
  isPreviewClaimed,
  requireCapability,
  verifyPreviewLogin,
} from '../auth.ts';
import { getSupabaseAdmin, isSupabaseConfigured } from '../config.ts';
import { AppError } from '../errors.ts';
import { buildOpenApiSpec } from '../openapi.ts';
import { realtimeHub, type PublicRealtimePayload } from '../realtime.ts';
import { festivalService, runWithIdempotency } from '../store/festivalService.ts';
import { z } from 'zod';

function parseUuid(value: unknown, label = 'id'): string {
  const result = uuidSchema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, 'INVALID_ID', `Invalid UUID parameter: ${label}.`);
  }
  return result.data;
}

function getIdempotencyKey(request: FastifyRequest): string | undefined {
  const raw = request.headers['idempotency-key'];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim().slice(0, 128) : undefined;
}

export async function registerApiRoutes(app: FastifyInstance) {
  // -------------------------------------------------------------------------
  // 8.1 Health, readiness, meta & public realtime SSE stream
  // -------------------------------------------------------------------------
  app.get('/health', async () => ({ status: 'ok', timestamp: new Date().toISOString() }));

  app.get('/openapi.json', async () => buildOpenApiSpec());

  app.get('/ready', async () => {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { error } = await supabase.from('departments').select('id').limit(1);
      if (error) {
        throw new AppError(503, 'DATABASE_NOT_READY', 'Database connectivity check failed.');
      }
      return { status: 'ready', mode: 'supabase' };
    }
    return { status: 'ready', mode: 'preview' };
  });

  app.get('/meta', async (): Promise<FestivalMeta> => ({
    festivalName: 'Kalotsavam 2027',
    institutionName: 'MAMO College',
    editionLabel: 'Annual Fine Arts Festival',
    storageMode: isSupabaseConfigured() ? 'supabase' : 'preview',
    authMode: getAuthMode(),
    leaderboardFilters: LEADERBOARD_FILTERS,
    scoringRules: {
      individual: INDIVIDUAL_SCORING,
      group: GROUP_SCORING,
    },
    years: (Object.keys(STUDENT_YEAR_LABELS) as StudentYear[]).map((key) => ({
      key,
      label: STUDENT_YEAR_LABELS[key],
    })),
    genders: (Object.keys(STUDENT_GENDER_LABELS) as StudentGender[]).map((key) => ({
      key,
      label: STUDENT_GENDER_LABELS[key],
    })),
    recallReasons: RECALL_REASONS,
  }));

  app.get('/realtime/stream', async (request, reply) => {
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache, no-transform');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.setHeader('X-Accel-Buffering', 'no');
    reply.raw.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const onPublicEvent = (payload: PublicRealtimePayload) => {
      try {
        reply.raw.write(`event: update\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // Ignore broken pipe
      }
    };

    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    realtimeHub.on('public', onPublicEvent);
    request.raw.on('close', () => {
      clearInterval(heartbeat);
      realtimeHub.off('public', onPublicEvent);
    });
  });

  // -------------------------------------------------------------------------
  // 8.2 Auth & preview first-run setup (no hardcoded passwords)
  // -------------------------------------------------------------------------
  app.get('/auth/status', async () => ({
    authMode: getAuthMode(),
    claimed: isPreviewClaimed(),
  }));

  app.post('/auth/preview/claim', async (request, reply) => {
    const body = previewClaimSchema.parse(request.body);
    const result = claimPreviewAdmin(body.displayName, body.passcode);
    return reply.status(201).send(result);
  });

  app.post('/auth/preview/login', async (request) => {
    const body = previewLoginSchema.parse(request.body);
    return verifyPreviewLogin(body.passcode);
  });

  app.get('/admin/me', { preHandler: [async (req) => { await authenticateAdmin(req); }] }, async (request) => {
    return request.admin!;
  });

  app.get('/admin/admins', { preHandler: [requireCapability('manage_admins')] }, async () => {
    return { items: await festivalService.listAdmins() };
  });

  app.post('/admin/admins', { preHandler: [requireCapability('manage_admins')] }, async (request, reply) => {
    const body = adminCreateSchema.parse(request.body);
    const admin = await festivalService.createAdmin(body, request.admin!, String(request.id));
    return reply.status(201).send(admin);
  });

  app.patch('/admin/admins/:userId', { preHandler: [requireCapability('manage_admins')] }, async (request) => {
    const { userId } = request.params as { userId: string };
    const body = adminUpdateSchema.parse(request.body);
    return festivalService.updateAdmin(parseUuid(userId, 'userId'), body, request.admin!, String(request.id));
  });

  app.delete('/admin/admins/:userId', { preHandler: [requireCapability('manage_admins')] }, async (request) => {
    const { userId } = request.params as { userId: string };
    return festivalService.updateAdmin(parseUuid(userId, 'userId'), { isActive: false }, request.admin!, String(request.id));
  });

  // -------------------------------------------------------------------------
  // 8.3 Departments
  // -------------------------------------------------------------------------
  app.get('/departments', async () => ({ items: await festivalService.listDepartments(false) }));

  app.get('/admin/departments', { preHandler: [requireCapability('read_students_departments')] }, async () => ({
    items: await festivalService.listDepartments(true),
  }));

  app.post('/admin/departments', { preHandler: [requireCapability('manage_students_departments')] }, async (request, reply) => {
    const body = departmentCreateSchema.parse(request.body);
    const dept = await festivalService.createDepartment(
      { code: String(body.code), name: body.name, displayOrder: body.displayOrder },
      request.admin!,
      String(request.id),
    );
    return reply.status(201).send(dept);
  });

  app.patch('/admin/departments/:id', { preHandler: [requireCapability('manage_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = departmentUpdateSchema.parse(request.body);
    return festivalService.updateDepartment(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.patch('/admin/departments/:id/status', { preHandler: [requireCapability('manage_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = statusToggleSchema.parse(request.body);
    return festivalService.updateDepartment(parseUuid(id), { isActive: body.isActive }, request.admin!, String(request.id));
  });

  // -------------------------------------------------------------------------
  // 8.4 Students (no photo fields anywhere)
  // -------------------------------------------------------------------------
  app.get('/students', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const year = q.year ? studentYearSchema.parse(q.year) : undefined;
    const deptId = q.departmentId ? parseUuid(q.departmentId, 'departmentId') : undefined;
    return {
      items: await festivalService.listStudents({
        q: q.q,
        departmentId: deptId,
        year,
        includePrivate: false,
      }),
    };
  });

  app.get('/students/:id', async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.getPublicStudentProfile(parseUuid(id));
  });

  app.get('/admin/students', { preHandler: [requireCapability('read_students_departments')] }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const year = q.year ? studentYearSchema.parse(q.year) : undefined;
    const gender = q.gender ? studentGenderSchema.parse(q.gender) : undefined;
    const deptId = q.departmentId ? parseUuid(q.departmentId, 'departmentId') : undefined;
    const isActive = q.isActive === undefined ? undefined : q.isActive === 'true';
    return {
      items: await festivalService.listStudents({
        q: q.q,
        departmentId: deptId,
        year,
        gender,
        isActive,
        includePrivate: true,
      }),
    };
  });

  app.get('/admin/students/lookup', { preHandler: [requireCapability('read_students_departments')] }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const year = q.year ? studentYearSchema.parse(q.year) : undefined;
    const gender = q.gender ? studentGenderSchema.parse(q.gender) : undefined;
    const deptId = q.departmentId ? parseUuid(q.departmentId, 'departmentId') : undefined;
    return {
      items: await festivalService.listStudents({
        q: q.q,
        departmentId: deptId,
        year,
        gender,
        isActive: true,
        includePrivate: true,
      }),
    };
  });

  app.get('/admin/students/:id', { preHandler: [requireCapability('read_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.getStudentById(parseUuid(id), true);
  });

  app.post('/admin/students', { preHandler: [requireCapability('manage_students_departments')] }, async (request, reply) => {
    const body = studentCreateSchema.parse(request.body);
    const result = await festivalService.createStudent(body, request.admin!, String(request.id));
    return reply.status(201).send(result);
  });

  app.patch('/admin/students/:id', { preHandler: [requireCapability('manage_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = studentUpdateSchema.parse(request.body);
    return festivalService.updateStudent(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.patch('/admin/students/:id/status', { preHandler: [requireCapability('manage_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = statusToggleSchema.parse(request.body);
    return festivalService.updateStudent(parseUuid(id), { isActive: body.isActive }, request.admin!, String(request.id));
  });

  // -------------------------------------------------------------------------
  // 8.5 Events & JSON Import
  // -------------------------------------------------------------------------
  app.get('/events', async () => ({ items: await festivalService.listEvents(false) }));

  app.get('/events/:id', async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.getPublicEventDetail(parseUuid(id));
  });

  app.get('/events/:eventId/published-result', async (request) => {
    const { eventId } = request.params as { eventId: string };
    return festivalService.getPublishedResultByEvent(parseUuid(eventId, 'eventId'));
  });

  app.get('/admin/events', { preHandler: [requireCapability('read_events_entries')] }, async () => ({
    items: await festivalService.listEvents(true),
  }));

  app.get('/admin/events/:id', { preHandler: [requireCapability('read_events_entries')] }, async (request) => {
    const { id } = request.params as { id: string };
    const eventId = parseUuid(id);
    const all = await festivalService.listEvents(true);
    const event = all.find((e) => e.id === eventId);
    if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    return {
      ...event,
      entries: festivalService.listEventEntries(eventId),
      revisions: festivalService.listEventRevisions(eventId),
    };
  });

  app.post('/admin/events', { preHandler: [requireCapability('manage_events_entries')] }, async (request, reply) => {
    const body = eventCreateSchema.parse(request.body);
    const ev = await festivalService.createEvent(body, request.admin!, String(request.id));
    return reply.status(201).send(ev);
  });

  app.patch('/admin/events/:id', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = eventUpdateSchema.parse(request.body);
    return festivalService.updateEvent(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.patch('/admin/events/:id/status', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = statusToggleSchema.parse(request.body);
    return festivalService.updateEvent(parseUuid(id), { isActive: body.isActive }, request.admin!, String(request.id));
  });

  app.post('/admin/events/import/validate', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const body = eventsImportPayloadSchema.parse(request.body);
    return festivalService.validateEventsImport(body.events);
  });

  app.post('/admin/events/import', { preHandler: [requireCapability('manage_events_entries')] }, async (request, reply) => {
    const body = eventsImportPayloadSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 201,
      body: await festivalService.importEvents(body.events, body.updateExisting, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  // -------------------------------------------------------------------------
  // 8.6 Event Entries & Members
  // -------------------------------------------------------------------------
  app.get('/admin/events/:eventId/entries', { preHandler: [requireCapability('read_events_entries')] }, async (request) => {
    const { eventId } = request.params as { eventId: string };
    return { items: festivalService.listEventEntries(parseUuid(eventId, 'eventId')) };
  });

  app.post('/admin/events/:eventId/entries', { preHandler: [requireCapability('manage_events_entries')] }, async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    const body = entryCreateSchema.parse(request.body);
    const entry = await festivalService.createEventEntry(parseUuid(eventId, 'eventId'), body, request.admin!, String(request.id));
    return reply.status(201).send(entry);
  });

  app.get('/admin/entries/:entryId', { preHandler: [requireCapability('read_events_entries')] }, async (request) => {
    const { entryId } = request.params as { entryId: string };
    return festivalService.getEntryById(parseUuid(entryId, 'entryId'));
  });

  app.patch('/admin/entries/:entryId', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const { entryId } = request.params as { entryId: string };
    const body = entryUpdateSchema.parse(request.body);
    return festivalService.updateEventEntry(parseUuid(entryId, 'entryId'), body, request.admin!, String(request.id));
  });

  app.put('/admin/entries/:entryId/members', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const { entryId } = request.params as { entryId: string };
    const body = entryMembersReplaceSchema.parse(request.body);
    return festivalService.replaceEntryMembers(parseUuid(entryId, 'entryId'), body.memberStudentIds, request.admin!, String(request.id));
  });

  app.delete('/admin/entries/:entryId', { preHandler: [requireCapability('manage_events_entries')] }, async (request, reply) => {
    const { entryId } = request.params as { entryId: string };
    await festivalService.deleteUnusedEntry(parseUuid(entryId, 'entryId'), request.admin!, String(request.id));
    return reply.status(204).send();
  });

  // -------------------------------------------------------------------------
  // 8.7 & 8.8 Results, Publication, Recall, Correction, History & Audit Logs
  // -------------------------------------------------------------------------
  app.get('/admin/events/:eventId/results', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { eventId } = request.params as { eventId: string };
    return { items: festivalService.listEventRevisions(parseUuid(eventId, 'eventId')) };
  });

  app.post('/admin/events/:eventId/results', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    const body = resultRevisionCreateSchema.parse(request.body ?? {});
    const rev = await festivalService.createDraftRevision(parseUuid(eventId, 'eventId'), body, request.admin!, String(request.id));
    return reply.status(201).send(rev);
  });

  app.get('/admin/results/:revisionId', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    return festivalService.getRevisionById(parseUuid(revisionId, 'revisionId'));
  });

  app.patch('/admin/results/:revisionId', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    const body = resultRevisionUpdateSchema.parse(request.body);
    return festivalService.updateDraftRevision(parseUuid(revisionId, 'revisionId'), body.notes, request.admin!, String(request.id));
  });

  app.put('/admin/results/:revisionId/winners', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    const body = resultWinnersReplaceSchema.parse(request.body);
    return festivalService.replaceDraftWinners(parseUuid(revisionId, 'revisionId'), body.winners, request.admin!, String(request.id));
  });

  app.post('/admin/results/:revisionId/winners', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId } = request.params as { revisionId: string };
    const body = resultWinnerInputSchema.parse(request.body);
    const rev = await festivalService.addDraftWinner(parseUuid(revisionId, 'revisionId'), body, request.admin!, String(request.id));
    return reply.status(201).send(rev);
  });

  app.patch('/admin/results/:revisionId/winners/:winnerId', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId, winnerId } = request.params as { revisionId: string; winnerId: string };
    const body = z.object({ position: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).parse(request.body);
    return festivalService.updateDraftWinner(parseUuid(revisionId, 'revisionId'), parseUuid(winnerId, 'winnerId'), body.position, request.admin!, String(request.id));
  });

  app.delete('/admin/results/:revisionId/winners/:winnerId', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId, winnerId } = request.params as { revisionId: string; winnerId: string };
    return festivalService.removeDraftWinner(parseUuid(revisionId, 'revisionId'), parseUuid(winnerId, 'winnerId'), request.admin!, String(request.id));
  });

  app.post('/admin/results/:revisionId/validate', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    return festivalService.validateRevisionForPublication(parseUuid(revisionId, 'revisionId'));
  });

  app.post('/admin/results/:revisionId/publish', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId } = request.params as { revisionId: string };
    const id = parseUuid(revisionId, 'revisionId');
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 200,
      body: await festivalService.publishRevision(id, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  app.post('/admin/results/:revisionId/recall', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId } = request.params as { revisionId: string };
    const id = parseUuid(revisionId, 'revisionId');
    const body = recallSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 200,
      body: await festivalService.recallRevision(id, body, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  app.post('/admin/results/:revisionId/winners/:winnerId/recall', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId, winnerId } = request.params as { revisionId: string; winnerId: string };
    const body = recallSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 200,
      body: await festivalService.recallWinner(parseUuid(revisionId, 'revisionId'), parseUuid(winnerId, 'winnerId'), body, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  app.post('/admin/results/:revisionId/winners/:winnerId/restore', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId, winnerId } = request.params as { revisionId: string; winnerId: string };
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 200,
      body: await festivalService.restoreWinner(parseUuid(revisionId, 'revisionId'), parseUuid(winnerId, 'winnerId'), request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  app.post('/admin/results/:revisionId/correct', { preHandler: [requireCapability('manage_results')] }, async (request, reply) => {
    const { revisionId } = request.params as { revisionId: string };
    const rev = await festivalService.createCorrectedRevision(parseUuid(revisionId, 'revisionId'), request.admin!, String(request.id));
    return reply.status(201).send(rev);
  });

  app.get('/admin/results/:revisionId/history', { preHandler: [requireCapability('manage_results')] }, async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    const rev = festivalService.getRevisionById(parseUuid(revisionId, 'revisionId'));
    return {
      revision: rev,
      eventRevisions: festivalService.listEventRevisions(rev.eventId),
    };
  });

  app.get('/admin/audit-logs', { preHandler: [async (req) => { await authenticateAdmin(req); }] }, async (request) => {
    const admin = request.admin!;
    const q = request.query as Record<string, string | undefined>;
    const canReadAll = hasCapability(admin.role, 'read_all_audit');
    return {
      items: await festivalService.listAuditLogs({
        actorUserId: canReadAll ? undefined : admin.userId,
        entityType: q.entityType,
        limit: q.limit ? Number(q.limit) : 50,
      }),
    };
  });

  app.get('/admin/import-jobs', { preHandler: [requireCapability('manage_events_entries')] }, async (request) => {
    const q = request.query as Record<string, string | undefined>;
    return {
      items: await festivalService.listImportJobs(q.limit ? Number(q.limit) : 50),
    };
  });

  // -------------------------------------------------------------------------
  // 8.9 Department Penalties
  // -------------------------------------------------------------------------
  app.get('/admin/departments/:id/penalties', { preHandler: [requireCapability('read_students_departments')] }, async (request) => {
    const { id } = request.params as { id: string };
    return { items: festivalService.listDepartmentPenalties(parseUuid(id)) };
  });

  app.post('/admin/departments/:id/penalties', { preHandler: [requireCapability('manage_penalties')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = penaltyCreateSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 201,
      body: await festivalService.createPenalty(parseUuid(id), body, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  app.get('/admin/penalties/:penaltyId', { preHandler: [requireCapability('manage_penalties')] }, async (request) => {
    const { penaltyId } = request.params as { penaltyId: string };
    return festivalService.getPenaltyById(parseUuid(penaltyId, 'penaltyId'));
  });

  app.post('/admin/penalties/:penaltyId/reverse', { preHandler: [requireCapability('manage_penalties')] }, async (request, reply) => {
    const { penaltyId } = request.params as { penaltyId: string };
    const body = penaltyReverseSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 201,
      body: await festivalService.reversePenalty(parseUuid(penaltyId, 'penaltyId'), body.correctionReason, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  // -------------------------------------------------------------------------
  // 8.10 Public Leaderboards & CSV Exports (formula-injection protected)
  // -------------------------------------------------------------------------
  app.get('/leaderboards/departments', async () => ({
    items: await festivalService.getDepartmentLeaderboard(),
  }));

  app.get('/leaderboards/departments/export.csv', async (_request, reply) => {
    const rows = await festivalService.getDepartmentLeaderboard();
    const lines = [
      ['Rank', 'Department', 'Earned Points', 'Penalty Points', 'Final Points'].join(','),
      ...rows.map((r) =>
        [
          escapeCsvCell(r.rank),
          escapeCsvCell(r.departmentName),
          escapeCsvCell(r.earnedPoints),
          escapeCsvCell(r.penaltyPoints),
          escapeCsvCell(r.finalPoints),
        ].join(','),
      ),
    ];
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="mamo-department-leaderboard.csv"')
      .send(lines.join('\n'));
  });

  app.get('/leaderboards/individuals', async (request) => {
    const q = request.query as Record<string, string | undefined>;
    const filter = leaderboardFilterSchema.parse(q.filter || 'overall');
    const departmentId = q.departmentId ? parseUuid(q.departmentId, 'departmentId') : undefined;
    const year = q.year ? studentYearSchema.parse(q.year) : undefined;
    const limit = q.limit ? Math.min(Math.max(Number(q.limit), 1), 100) : undefined;
    return {
      filter,
      items: await festivalService.getIndividualLeaderboard(filter, { departmentId, year, limit }),
    };
  });

  app.get('/leaderboards/individuals/export.csv', async (request, reply) => {
    const q = request.query as Record<string, string | undefined>;
    const filter = leaderboardFilterSchema.parse(q.filter || 'overall');
    const departmentId = q.departmentId ? parseUuid(q.departmentId, 'departmentId') : undefined;
    const year = q.year ? studentYearSchema.parse(q.year) : undefined;
    const rows = await festivalService.getIndividualLeaderboard(filter, { departmentId, year });
    // Default omit register number from public CSV export (backend.md Section 5.3)
    const lines = [
      ['Rank', 'Student Name', 'Department', 'Year', 'Points'].join(','),
      ...rows.map((r) =>
        [
          escapeCsvCell(r.rank),
          escapeCsvCell(r.fullName),
          escapeCsvCell(r.departmentName),
          escapeCsvCell(STUDENT_YEAR_LABELS[r.year]),
          escapeCsvCell(r.points),
        ].join(','),
      ),
    ];
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="mamo-${filter}-leaderboard.csv"`)
      .send(lines.join('\n'));
  });

  // -------------------------------------------------------------------------
  // 8.11 Schedule & JSON Import
  // -------------------------------------------------------------------------
  app.get('/schedule', async () => ({ items: festivalService.listSchedule(false) }));

  app.get('/schedule/:id', async (request) => {
    const { id } = request.params as { id: string };
    const item = festivalService.listSchedule(false).find((s) => s.id === parseUuid(id));
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Schedule item not found.');
    return item;
  });

  app.get('/admin/schedule', { preHandler: [requireCapability('manage_schedule')] }, async () => ({
    items: festivalService.listSchedule(true),
  }));

  app.post('/admin/schedule', { preHandler: [requireCapability('manage_schedule')] }, async (request, reply) => {
    const body = scheduleCreateSchema.parse(request.body);
    const item = await festivalService.createScheduleItem(body, request.admin!, String(request.id));
    return reply.status(201).send(item);
  });

  app.patch('/admin/schedule/:id', { preHandler: [requireCapability('manage_schedule')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = scheduleUpdateSchema.parse(request.body);
    return festivalService.updateScheduleItem(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.patch('/admin/schedule/:id/status', { preHandler: [requireCapability('manage_schedule')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = scheduleStatusSchema.parse(request.body);
    return festivalService.updateScheduleItem(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.delete('/admin/schedule/:id', { preHandler: [requireCapability('manage_schedule')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await festivalService.deleteScheduleItem(parseUuid(id), request.admin!, String(request.id));
    return reply.status(204).send();
  });

  app.post('/admin/schedule/import/validate', { preHandler: [requireCapability('manage_schedule')] }, async (request) => {
    const body = scheduleImportPayloadSchema.parse(request.body);
    return festivalService.validateScheduleImport(body.schedule);
  });

  app.post('/admin/schedule/import', { preHandler: [requireCapability('manage_schedule')] }, async (request, reply) => {
    const body = scheduleImportPayloadSchema.parse(request.body);
    const out = await runWithIdempotency(getIdempotencyKey(request), async () => ({
      statusCode: 201,
      body: await festivalService.importSchedule(body.schedule, body.updateExisting, request.admin!, String(request.id)),
    }));
    return reply.status(out.statusCode).send(out.body);
  });

  // -------------------------------------------------------------------------
  // 8.12 Announcements
  // -------------------------------------------------------------------------
  app.get('/announcements', async () => ({ items: festivalService.listAnnouncements(true) }));

  app.get('/announcements/:id', async (request) => {
    const { id } = request.params as { id: string };
    const item = festivalService.listAnnouncements(true).find((a) => a.id === parseUuid(id));
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Announcement not found.');
    return item;
  });

  app.get('/admin/announcements', { preHandler: [requireCapability('manage_announcements')] }, async () => ({
    items: festivalService.listAnnouncements(false),
  }));

  app.post('/admin/announcements', { preHandler: [requireCapability('manage_announcements')] }, async (request, reply) => {
    const body = announcementCreateSchema.parse(request.body);
    const item = await festivalService.createAnnouncement(body, request.admin!, String(request.id));
    return reply.status(201).send(item);
  });

  app.patch('/admin/announcements/:id', { preHandler: [requireCapability('manage_announcements')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = announcementUpdateSchema.parse(request.body);
    return festivalService.updateAnnouncement(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.post('/admin/announcements/:id/publish', { preHandler: [requireCapability('manage_announcements')] }, async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.setAnnouncementStatus(parseUuid(id), 'published', request.admin!, String(request.id));
  });

  app.post('/admin/announcements/:id/archive', { preHandler: [requireCapability('manage_announcements')] }, async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.setAnnouncementStatus(parseUuid(id), 'archived', request.admin!, String(request.id));
  });

  // -------------------------------------------------------------------------
  // 8.13 & 8.14 Result Templates & Poster Data / PNG Download
  // -------------------------------------------------------------------------
  app.get('/result-template', async () => festivalService.getActiveTemplate());

  app.get('/result-template/image', async (_request, reply) => {
    const { buffer, mimeType } = await festivalService.getActiveTemplateImage();
    return reply
      .header('Content-Type', mimeType)
      .header('Cache-Control', 'public, max-age=300')
      .send(buffer);
  });

  app.get('/events/:eventId/poster.png', async (request, reply) => {
    const { eventId } = request.params as { eventId: string };
    const { buffer, fileName } = await festivalService.renderEventPosterPng(parseUuid(eventId, 'eventId'));
    return reply
      .header('Content-Type', 'image/png')
      .header('Content-Disposition', `attachment; filename="${fileName}"`)
      .send(buffer);
  });

  app.get('/results/:revisionId/poster-data', async (request) => {
    const { revisionId } = request.params as { revisionId: string };
    return festivalService.getPosterDataByRevision(parseUuid(revisionId, 'revisionId'));
  });

  app.get('/results/:revisionId/poster.png', async (request, reply) => {
    const { revisionId } = request.params as { revisionId: string };
    const { buffer, fileName } = await festivalService.renderRevisionPosterPng(parseUuid(revisionId, 'revisionId'));
    return reply
      .header('Content-Type', 'image/png')
      .header('Content-Disposition', `attachment; filename="${fileName}"`)
      .send(buffer);
  });

  app.get('/admin/result-templates', { preHandler: [requireCapability('manage_templates')] }, async () => ({
    items: await festivalService.listTemplates(),
  }));

  app.post('/admin/result-templates/upload-url', { preHandler: [requireCapability('manage_templates')] }, async (request) => {
    const body = z
      .object({
        fileName: z.string().trim().min(1).max(120),
        mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      })
      .parse(request.body);
    return festivalService.createSignedTemplateUploadUrl(body.fileName, body.mimeType);
  });

  app.post('/admin/result-templates', { preHandler: [requireCapability('manage_templates')] }, async (request, reply) => {
    const body = templateCreateSchema.parse(request.body);
    const tpl = await festivalService.registerTemplate(body, request.admin!, String(request.id));
    return reply.status(201).send(tpl);
  });

  app.patch('/admin/result-templates/:id', { preHandler: [requireCapability('manage_templates')] }, async (request) => {
    const { id } = request.params as { id: string };
    const body = templateUpdateSchema.parse(request.body);
    return festivalService.updateTemplate(parseUuid(id), body, request.admin!, String(request.id));
  });

  app.post('/admin/result-templates/:id/activate', { preHandler: [requireCapability('manage_templates')] }, async (request) => {
    const { id } = request.params as { id: string };
    return festivalService.activateTemplate(parseUuid(id), request.admin!, String(request.id));
  });

  app.delete('/admin/result-templates/:id', { preHandler: [requireCapability('manage_templates')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    await festivalService.deleteTemplate(parseUuid(id), request.admin!, String(request.id));
    return reply.status(204).send();
  });
}
