import type {
  AdminProfile,
  Announcement,
  AuditLogEntry,
  DepartmentPenalty,
  EventEntry,
  EventStatus,
  FestivalEvent,
  IndividualLeaderboardRow,
  LeaderboardFilter,
  PosterLayoutConfig,
  PublicEventDetail,
  PublicPosterData,
  ResultRevision,
  ResultTemplate,
  ResultWinner,
  ScheduleItem,
  StudentGender,
  StudentYear,
} from '../../shared/types.ts';
import { applyCompetitionRanking, getDepartmentPoints, getIndividualPoints, STUDENT_YEAR_LABELS } from '../../shared/scoring.ts';
import { buildPosterPlacements } from '../../shared/poster.ts';
import { getSupabaseAdmin } from '../config.ts';
import { AppError } from '../errors.ts';

/**
 * Full Supabase PostgREST implementation covering all backend.md modules
 * when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are configured.
 */

export const supabaseOps = {
  async listImportJobs(limit = 50) {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('import_jobs')
      .select('id, import_type, file_name, status, total_rows, inserted_rows, updated_rows, skipped_rows, error_report, created_by, created_at, completed_at')
      .order('created_at', { ascending: false })
      .limit(Math.min(limit, 100));
    if (error) throw error;
    return (data || []).map((r) => ({
      id: r.id,
      importType: r.import_type as 'events' | 'schedule',
      fileName: r.file_name,
      status: r.status as 'validated' | 'completed' | 'failed',
      totalRows: r.total_rows,
      insertedRows: r.inserted_rows,
      updatedRows: r.updated_rows,
      skippedRows: r.skipped_rows,
      errorReport: r.error_report,
      createdBy: r.created_by,
      createdAt: r.created_at,
      completedAt: r.completed_at,
    }));
  },

  async updateEvent(
    id: string,
    input: { code?: string | null; name?: string; participationType?: 'individual' | 'group'; stageType?: 'onstage' | 'offstage'; description?: string | null; isActive?: boolean },
  ): Promise<FestivalEvent> {
    const supabase = getSupabaseAdmin()!;
    const updates: Record<string, unknown> = {};
    if (input.code !== undefined) updates.code = input.code;
    if (input.name !== undefined) updates.name = input.name;
    if (input.participationType !== undefined) updates.participation_type = input.participationType;
    if (input.stageType !== undefined) updates.stage_type = input.stageType;
    if (input.description !== undefined) updates.description = input.description;
    if (input.isActive !== undefined) updates.is_active = input.isActive;
    const { data, error } = await supabase.from('events').update(updates).eq('id', id).select('*').maybeSingle();
    if (error || !data) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    return {
      id: data.id,
      code: data.code,
      name: data.name,
      participationType: data.participation_type,
      stageType: data.stage_type,
      description: data.description,
      isActive: data.is_active,
      sourceType: data.source_type,
      externalSourceId: data.external_source_id,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  },

  async importEvents(
    rows: Array<{ sourceId: string; code?: string | null; name: string; participationType: 'individual' | 'group'; stageType: 'onstage' | 'offstage'; description?: string | null }>,
    updateExisting: boolean,
    actor: AdminProfile,
  ) {
    const supabase = getSupabaseAdmin()!;
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.sourceId)) {
        throw new AppError(422, 'IMPORT_VALIDATION_FAILED', `Duplicate sourceId "${row.sourceId}" in import payload.`);
      }
      seen.add(row.sourceId);
    }

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    for (const row of rows) {
      const { data: existing } = await supabase
        .from('events')
        .select('id')
        .eq('source_type', 'json_import')
        .eq('external_source_id', row.sourceId)
        .maybeSingle();

      if (existing) {
        if (updateExisting) {
          await supabase
            .from('events')
            .update({
              code: row.code || null,
              name: row.name,
              participation_type: row.participationType,
              stage_type: row.stageType,
              description: row.description || null,
            })
            .eq('id', existing.id);
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        await supabase.from('events').insert({
          code: row.code || null,
          name: row.name,
          participation_type: row.participationType,
          stage_type: row.stageType,
          description: row.description || null,
          source_type: 'json_import',
          external_source_id: row.sourceId,
        });
        inserted += 1;
      }
    }

    const { data: job } = await supabase
      .from('import_jobs')
      .insert({
        import_type: 'events',
        file_name: 'events-import.json',
        status: 'completed',
        total_rows: rows.length,
        inserted_rows: inserted,
        updated_rows: updated,
        skipped_rows: skipped,
        created_by: actor.userId,
        completed_at: new Date().toISOString(),
      })
      .select('*')
      .single();

    return {
      id: job?.id,
      importType: 'events',
      status: 'completed',
      totalRows: rows.length,
      insertedRows: inserted,
      updatedRows: updated,
      skippedRows: skipped,
      createdAt: job?.created_at,
      completedAt: job?.completed_at,
    };
  },

  async listEventEntries(eventId: string): Promise<EventEntry[]> {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('event_entries')
      .select('id, event_id, entry_label, department_id, created_at, created_by, departments(name), event_entry_members(student_id, students(id, full_name, year, gender, department_id))')
      .eq('event_id', eventId)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data || []).map((e) => ({
      id: e.id,
      eventId: e.event_id,
      entryLabel: e.entry_label,
      departmentId: e.department_id,
      departmentName: (e.departments as unknown as { name: string } | null)?.name,
      members: ((e.event_entry_members || []) as unknown as Array<{ students: { id: string; full_name: string; year: StudentYear; gender: StudentGender; department_id: string } | null }>)
        .map((m) => m.students)
        .filter((s): s is { id: string; full_name: string; year: StudentYear; gender: StudentGender; department_id: string } => Boolean(s))
        .map((s) => ({
          studentId: s.id,
          fullName: s.full_name,
          year: s.year,
          gender: s.gender,
          departmentId: s.department_id,
        })),
      createdAt: e.created_at,
      createdBy: e.created_by,
    }));
  },

  async createEventEntry(
    eventId: string,
    input: { entryLabel?: string | null; departmentId: string; memberStudentIds: string[] },
    actor: AdminProfile,
  ): Promise<EventEntry> {
    const supabase = getSupabaseAdmin()!;
    const { data: ev } = await supabase.from('events').select('id, participation_type, is_active').eq('id', eventId).maybeSingle();
    if (!ev) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    const unique = new Set(input.memberStudentIds);
    if (unique.size !== input.memberStudentIds.length) {
      throw new AppError(422, 'DUPLICATE_MEMBER', 'Duplicate students are not allowed in the same entry.');
    }
    if (ev.participation_type === 'individual' && input.memberStudentIds.length !== 1) {
      throw new AppError(422, 'INVALID_MEMBER_COUNT', 'An individual event entry must contain exactly one student.');
    }
    const { data: studs } = await supabase
      .from('students')
      .select('id, full_name, department_id, is_active')
      .in('id', input.memberStudentIds);
    if (!studs || studs.length !== input.memberStudentIds.length) {
      throw new AppError(422, 'INVALID_STUDENT', 'One or more students do not exist.');
    }
    for (const s of studs) {
      if (!s.is_active) throw new AppError(422, 'INVALID_STUDENT', `Student "${s.full_name}" is inactive.`);
      if (s.department_id !== input.departmentId) {
        throw new AppError(422, 'CROSS_DEPARTMENT_GROUP', `Student "${s.full_name}" belongs to a different department.`);
      }
    }

    const { data: entry, error } = await supabase
      .from('event_entries')
      .insert({
        event_id: eventId,
        entry_label: input.entryLabel || null,
        department_id: input.departmentId,
        created_by: actor.userId,
      })
      .select('id')
      .single();
    if (error || !entry) throw error;

    const { error: memErr } = await supabase.from('event_entry_members').insert(
      input.memberStudentIds.map((studentId) => ({ entry_id: entry.id, student_id: studentId })),
    );
    if (memErr) throw memErr;

    const list = await this.listEventEntries(eventId);
    return list.find((e) => e.id === entry.id)!;
  },

  async hydrateRevision(revisionId: string): Promise<ResultRevision> {
    const supabase = getSupabaseAdmin()!;
    const { data: rev, error } = await supabase
      .from('result_revisions')
      .select('*, events(participation_type)')
      .eq('id', revisionId)
      .maybeSingle();
    if (error || !rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');

    const participationType = (rev.events as unknown as { participation_type: 'individual' | 'group' })?.participation_type || 'individual';
    const { data: winRows } = await supabase
      .from('result_winners')
      .select('id, revision_id, entry_id, position, created_at, event_entries(entry_label, department_id, departments(name), event_entry_members(students(id, full_name, year))), result_winner_recalls(id, reason_code, justification, recalled_by, recalled_at, restored_at, restored_by)')
      .eq('revision_id', revisionId)
      .order('position', { ascending: true });

    const winners: ResultWinner[] = (winRows || []).map((w) => {
      const ee = w.event_entries as unknown as {
        entry_label: string | null;
        department_id: string;
        departments: { name: string } | null;
        event_entry_members: Array<{ students: { id: string; full_name: string; year: StudentYear } }>;
      };
      const recalls = (w.result_winner_recalls || []) as Array<{
        id: string;
        reason_code: string;
        justification: string;
        recalled_by: string;
        recalled_at: string;
        restored_at: string | null;
        restored_by: string | null;
      }>;
      const activeRecall = recalls.find((r) => r.restored_at === null) || null;
      const pos = w.position as 1 | 2 | 3;

      return {
        id: w.id,
        revisionId: w.revision_id,
        entryId: w.entry_id,
        position: pos,
        entryLabel: ee?.entry_label ?? null,
        departmentId: ee?.department_id ?? '',
        departmentName: ee?.departments?.name ?? '',
        members: (ee?.event_entry_members || []).map((m) => ({
          studentId: m.students.id,
          fullName: m.students.full_name,
          year: m.students.year,
        })),
        individualPoints: getIndividualPoints(pos),
        departmentPoints: getDepartmentPoints(participationType, pos),
        recall: activeRecall
          ? {
              id: activeRecall.id,
              reasonCode: activeRecall.reason_code,
              justification: activeRecall.justification,
              recalledBy: activeRecall.recalled_by,
              recalledAt: activeRecall.recalled_at,
              restoredAt: activeRecall.restored_at,
              restoredBy: activeRecall.restored_by,
            }
          : null,
        createdAt: w.created_at,
      };
    });

    return {
      id: rev.id,
      eventId: rev.event_id,
      revisionNumber: rev.revision_number,
      status: rev.status,
      notes: rev.notes,
      createdBy: rev.created_by,
      publishedBy: rev.published_by,
      publishedAt: rev.published_at,
      recalledBy: rev.recalled_by,
      recalledAt: rev.recalled_at,
      recallReasonCode: rev.recall_reason_code,
      recallJustification: rev.recall_justification,
      supersedesRevisionId: rev.supersedes_revision_id,
      winners,
      createdAt: rev.created_at,
      updatedAt: rev.updated_at,
    };
  },

  async listEventRevisions(eventId: string): Promise<ResultRevision[]> {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('result_revisions')
      .select('id')
      .eq('event_id', eventId)
      .order('revision_number', { ascending: false });
    if (error) throw error;
    return Promise.all((data || []).map((r) => this.hydrateRevision(r.id)));
  },

  async getPublicEventDetail(eventId: string): Promise<PublicEventDetail> {
    const supabase = getSupabaseAdmin()!;
    const { data: ev, error } = await supabase
      .from('events')
      .select('id, code, name, participation_type, stage_type, description')
      .eq('id', eventId)
      .eq('is_active', true)
      .maybeSingle();
    if (error || !ev) throw new AppError(404, 'NOT_FOUND', 'Event not found.');

    const { data: pubRev } = await supabase
      .from('result_revisions')
      .select('id')
      .eq('event_id', eventId)
      .eq('status', 'published')
      .maybeSingle();
    if (pubRev) {
      const posterData = await this.getPosterDataByRevision(pubRev.id);
      return {
        id: ev.id,
        code: ev.code,
        name: ev.name,
        participationType: ev.participation_type,
        stageType: ev.stage_type,
        description: ev.description,
        resultStatus: 'published',
        publishedResult: posterData,
        withdrawalNotice: null,
      };
    }

    const { data: recRev } = await supabase
      .from('result_revisions')
      .select('id')
      .eq('event_id', eventId)
      .eq('status', 'recalled')
      .limit(1)
      .maybeSingle();

    return {
      id: ev.id,
      code: ev.code,
      name: ev.name,
      participationType: ev.participation_type,
      stageType: ev.stage_type,
      description: ev.description,
      resultStatus: recRev ? 'withdrawn' : 'none',
      publishedResult: null,
      withdrawalNotice: recRev ? 'Result temporarily withdrawn for verification.' : null,
    };
  },

  async getPosterDataByRevision(revisionId: string): Promise<PublicPosterData> {
    const rev = await this.hydrateRevision(revisionId);
    if (rev.status !== 'published') {
      throw new AppError(404, 'NOT_FOUND', 'Published result revision not found.');
    }
    const supabase = getSupabaseAdmin()!;
    const { data: ev } = await supabase
      .from('events')
      .select('id, name, participation_type, stage_type')
      .eq('id', rev.eventId)
      .single();
    const participationType = ev?.participation_type || 'individual';
    const activeWinners = rev.winners.filter((w) => !w.recall || w.recall.restoredAt !== null);
    return {
      revisionId: rev.id,
      eventId: rev.eventId,
      eventName: ev?.name || '',
      participationType,
      stageType: ev?.stage_type || 'onstage',
      publishedAt: rev.publishedAt,
      winners: activeWinners.map((w) => ({
        position: w.position,
        entryLabel: w.entryLabel,
        departmentName: w.departmentName,
        members: w.members.map((m) => m.fullName),
        memberDetails: w.members.map((m) => ({
          fullName: m.fullName,
          year: m.year,
          yearLabel: STUDENT_YEAR_LABELS[m.year] || m.year,
        })),
      })),
      placements: buildPosterPlacements(participationType, activeWinners),
    };
  },

  async getIndividualLeaderboard(
    filter: LeaderboardFilter,
    opts?: { departmentId?: string; year?: StudentYear; limit?: number },
  ): Promise<IndividualLeaderboardRow[]> {
    const supabase = getSupabaseAdmin()!;
    const col =
      filter === 'sargapradipa'
        ? 'sargapradipa_points'
        : filter === 'kalapratibha'
        ? 'kalapratibha_points'
        : filter === 'kalathilakam'
        ? 'kalathilakam_points'
        : 'overall_points';

    let query = supabase
      .from('individual_points_by_student_view')
      .select(`student_id, full_name, department_id, department_name, year, gender, ${col}`)
      .gt(col, 0);

    if (filter === 'kalapratibha') query = query.eq('gender', 'male');
    if (filter === 'kalathilakam') query = query.eq('gender', 'female');
    if (opts?.departmentId) query = query.eq('department_id', opts.departmentId);
    if (opts?.year) query = query.eq('year', opts.year);

    const { data, error } = await query;
    if (error) throw error;

    const rows = (data || []).map((r) => {
      const rec = r as unknown as Record<string, unknown>;
      return {
        studentId: String(rec.student_id),
        fullName: String(rec.full_name),
        departmentId: String(rec.department_id),
        departmentName: String(rec.department_name),
        year: rec.year as StudentYear,
        gender: rec.gender as StudentGender,
        points: Number(rec[col] || 0),
      };
    });
    const ranked = applyCompetitionRanking(rows, (r) => r.points, (r) => r.fullName);
    return opts?.limit ? ranked.slice(0, opts.limit) : ranked;
  },

  async listDepartmentPenalties(departmentId: string): Promise<DepartmentPenalty[]> {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('department_penalties')
      .select('*, departments(name)')
      .eq('department_id', departmentId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    const reversedIds = new Set((data || []).filter((p) => p.reverses_penalty_id).map((p) => p.reverses_penalty_id));
    return (data || []).map((p) => ({
      id: p.id,
      departmentId: p.department_id,
      departmentName: (p.departments as unknown as { name: string } | null)?.name,
      points: Number(p.points),
      remarks: p.remarks,
      createdBy: p.created_by,
      createdAt: p.created_at,
      reversesPenaltyId: p.reverses_penalty_id,
      correctionReason: p.correction_reason,
      isReversed: reversedIds.has(p.id),
    }));
  },

  async listSchedule(includePrivate: boolean): Promise<ScheduleItem[]> {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('schedule_items')
      .select('*, events(name, stage_type, participation_type)')
      .order('event_date', { ascending: true })
      .order('start_time', { ascending: true })
      .order('display_order', { ascending: true });
    if (error) throw error;
    return (data || []).map((s) => {
      const ev = s.events as unknown as { name: string; stage_type: 'onstage' | 'offstage'; participation_type: 'individual' | 'group' } | null;
      return {
        id: s.id,
        eventId: s.event_id,
        eventName: ev?.name ?? null,
        stageType: ev?.stage_type ?? null,
        participationType: ev?.participation_type ?? null,
        externalSourceId: s.external_source_id,
        title: s.title,
        eventDate: s.event_date,
        startTime: s.start_time,
        endTime: s.end_time,
        venue: s.venue,
        status: s.status as EventStatus,
        adminNote: includePrivate ? s.admin_note : undefined,
        displayOrder: s.display_order,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      };
    });
  },

  async listAnnouncements(publicOnly: boolean): Promise<Announcement[]> {
    const supabase = getSupabaseAdmin()!;
    let query = supabase
      .from('announcements')
      .select('*, events(name)')
      .order('priority', { ascending: false })
      .order('published_at', { ascending: false });
    if (publicOnly) {
      query = query.eq('status', 'published');
    }
    const { data, error } = await query;
    if (error) throw error;
    const nowMs = Date.now();
    return (data || [])
      .filter((a) => !publicOnly || !a.expires_at || new Date(a.expires_at).getTime() > nowMs)
      .map((a) => ({
        id: a.id,
        title: a.title,
        body: a.body,
        type: a.type,
        relatedEventId: a.related_event_id,
        relatedEventName: (a.events as unknown as { name: string } | null)?.name ?? null,
        priority: a.priority,
        status: a.status,
        publishedAt: a.published_at,
        expiresAt: a.expires_at,
        createdBy: publicOnly ? undefined : a.created_by,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
      }));
  },

  async getActiveTemplate(): Promise<ResultTemplate | null> {
    const all = await this.listTemplates();
    return all.find((t) => t.isActive) || all[0] || null;
  },

  async listTemplates(): Promise<ResultTemplate[]> {
    const supabase = getSupabaseAdmin()!;
    const { data, error } = await supabase
      .from('result_templates')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data || []).map((t) => ({
      id: t.id,
      name: t.name,
      storageBucket: t.storage_bucket,
      storagePath: t.storage_path,
      assetUrl: supabase.storage.from(t.storage_bucket).getPublicUrl(t.storage_path).data.publicUrl,
      mimeType: t.mime_type,
      imageWidth: t.image_width,
      imageHeight: t.image_height,
      layoutConfig: t.layout_config as PosterLayoutConfig,
      isActive: t.is_active,
      createdAt: t.created_at,
      updatedAt: t.updated_at,
    }));
  },

  async listAuditLogs(opts: { actorUserId?: string; entityType?: string; limit?: number }): Promise<AuditLogEntry[]> {
    const supabase = getSupabaseAdmin()!;
    let query = supabase
      .from('audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(Math.min(opts.limit || 50, 100));
    if (opts.actorUserId) query = query.eq('actor_user_id', opts.actorUserId);
    if (opts.entityType) query = query.eq('entity_type', opts.entityType);
    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map((l) => ({
      id: l.id,
      actorUserId: l.actor_user_id,
      action: l.action,
      entityType: l.entity_type,
      entityId: l.entity_id,
      requestId: l.request_id,
      reason: l.reason,
      beforeData: l.before_data,
      afterData: l.after_data,
      createdAt: l.created_at,
    }));
  },
};
