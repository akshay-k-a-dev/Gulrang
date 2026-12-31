import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {
  applyCompetitionRanking,
  getDepartmentPoints,
  getIndividualPoints,
  STUDENT_YEAR_LABELS,
} from '../../shared/scoring.ts';
import { buildPosterPlacements } from '../../shared/poster.ts';
import { LOCAL_RESULT_TEMPLATE_PATH, renderPosterPng } from '../posterRenderer.ts';
import type {
  AdminProfile,
  AdminRole,
  Announcement,
  AuditLogEntry,
  Department,
  DepartmentLeaderboardRow,
  DepartmentPenalty,
  EventEntry,
  EventStatus,
  FestivalEvent,
  IndividualLeaderboardRow,
  LeaderboardFilter,
  PosterLayoutConfig,
  PublicEventDetail,
  PublicPosterData,
  PublicStudentProfile,
  ResultRevision,
  ResultTemplate,
  ResultWinner,
  ScheduleItem,
  Student,
  StudentGender,
  StudentYear,
} from '../../shared/types.ts';
import { DEFAULT_POSTER_TEMPLATE_URL, getSupabaseAdmin, isSupabaseConfigured } from '../config.ts';
import { AppError } from '../errors.ts';
import { realtimeHub } from '../realtime.ts';
import {
  createInitialPreviewState,
  type PreviewDataState,
  type RawEventEntry,
  type RawResultRevision,
} from './seed.ts';
import { supabaseOps } from './supabaseOps.ts';

const previewState: PreviewDataState = createInitialPreviewState();

function uid(): string {
  return crypto.randomUUID();
}

function nowIso(): string {
  return new Date().toISOString();
}

function assertPreviewSafe<T>(fn: () => T): T {
  return fn();
}

// ---------------------------------------------------------------------------
// Idempotency helper
// ---------------------------------------------------------------------------

export async function runWithIdempotency<T>(
  idempotencyKey: string | undefined,
  action: () => Promise<{ statusCode: number; body: T }>,
): Promise<{ statusCode: number; body: T; replayed: boolean }> {
  const key = idempotencyKey?.trim();
  if (!key) {
    const result = await action();
    return { ...result, replayed: false };
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin()!;
    const { data: existing } = await supabase
      .from('idempotency_keys')
      .select('status_code, response_body')
      .eq('key', key)
      .maybeSingle();
    if (existing) {
      return {
        statusCode: existing.status_code,
        body: existing.response_body as T,
        replayed: true,
      };
    }
    const result = await action();
    await supabase.from('idempotency_keys').insert({
      key,
      method: 'POST',
      path: 'api',
      status_code: result.statusCode,
      response_body: result.body as Record<string, unknown>,
    });
    return { ...result, replayed: false };
  }

  const cached = previewState.idempotency[key];
  if (cached) {
    return { statusCode: cached.statusCode, body: cached.body as T, replayed: true };
  }
  const result = await action();
  previewState.idempotency[key] = {
    statusCode: result.statusCode,
    body: result.body,
    createdAt: nowIso(),
  };
  return { ...result, replayed: false };
}

// ---------------------------------------------------------------------------
// Audit logging
// ---------------------------------------------------------------------------

async function recordAudit(input: {
  actor: AdminProfile;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string;
  reason?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}) {
  const entry: AuditLogEntry = {
    id: uid(),
    actorUserId: input.actor.userId,
    actorName: input.actor.displayName,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId,
    requestId: input.requestId,
    reason: input.reason ?? null,
    beforeData: input.beforeData ?? null,
    afterData: input.afterData ?? null,
    createdAt: nowIso(),
  };

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin()!;
    await supabase.from('audit_logs').insert({
      id: entry.id,
      actor_user_id: entry.actorUserId,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      request_id: entry.requestId,
      reason: entry.reason,
      before_data: entry.beforeData,
      after_data: entry.afterData,
    });
    return;
  }

  previewState.auditLogs.unshift(entry);
}

// ---------------------------------------------------------------------------
// Hydration helpers (preview mode)
// ---------------------------------------------------------------------------

function getDeptMap(): Map<string, Department> {
  return new Map(previewState.departments.map((d) => [d.id, d]));
}

function getStudentMap(): Map<string, Student> {
  return new Map(previewState.students.map((s) => [s.id, s]));
}

function getEventMap(): Map<string, FestivalEvent> {
  return new Map(previewState.events.map((e) => [e.id, e]));
}

function hydrateEntry(raw: RawEventEntry): EventEntry {
  const depts = getDeptMap();
  const students = getStudentMap();
  const dept = depts.get(raw.departmentId);
  return {
    id: raw.id,
    eventId: raw.eventId,
    entryLabel: raw.entryLabel,
    departmentId: raw.departmentId,
    departmentName: dept?.name || 'Unknown Department',
    members: raw.memberStudentIds
      .map((sid) => students.get(sid))
      .filter((s): s is Student => Boolean(s))
      .map((s) => ({
        studentId: s.id,
        fullName: s.fullName,
        year: s.year,
        gender: s.gender,
        departmentId: s.departmentId,
      })),
    createdAt: raw.createdAt,
    createdBy: raw.createdBy,
  };
}

function hydrateRevision(rev: RawResultRevision): ResultRevision {
  const event = getEventMap().get(rev.eventId);
  const depts = getDeptMap();
  const students = getStudentMap();
  const entryMap = new Map(previewState.entries.map((e) => [e.id, e]));

  const winners: ResultWinner[] = previewState.winners
    .filter((w) => w.revisionId === rev.id)
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
    .map((w) => {
      const entry = entryMap.get(w.entryId);
      const dept = entry ? depts.get(entry.departmentId) : undefined;
      const recall = previewState.winnerRecalls.find((r) => r.winnerId === w.id && r.restoredAt === null) || null;
      const members = (entry?.memberStudentIds || [])
        .map((sid) => students.get(sid))
        .filter((s): s is Student => Boolean(s))
        .map((s) => ({ studentId: s.id, fullName: s.fullName, year: s.year }));

      return {
        id: w.id,
        revisionId: w.revisionId,
        entryId: w.entryId,
        position: w.position,
        entryLabel: entry?.entryLabel ?? null,
        departmentId: entry?.departmentId ?? '',
        departmentName: dept?.name ?? 'Unknown Department',
        members,
        individualPoints: getIndividualPoints(w.position),
        departmentPoints: getDepartmentPoints(event?.participationType ?? 'individual', w.position),
        recall: recall
          ? {
              id: recall.id,
              reasonCode: recall.reasonCode,
              justification: recall.justification,
              recalledBy: recall.recalledBy,
              recalledAt: recall.recalledAt,
              restoredAt: recall.restoredAt,
              restoredBy: recall.restoredBy,
            }
          : null,
        createdAt: w.createdAt,
      };
    });

  return {
    ...rev,
    winners,
  };
}

function getActiveWinnersPreview() {
  const depts = getDeptMap();
  const students = getStudentMap();
  const events = getEventMap();
  const entryMap = new Map(previewState.entries.map((e) => [e.id, e]));
  const publishedRevs = new Map(
    previewState.revisions
      .filter((r) => r.status === 'published')
      .map((r) => [r.id, r]),
  );
  const activeRecallWinnerIds = new Set(
    previewState.winnerRecalls
      .filter((r) => r.restoredAt === null)
      .map((r) => r.winnerId),
  );

  return previewState.winners
    .filter((w) => publishedRevs.has(w.revisionId) && !activeRecallWinnerIds.has(w.id))
    .map((w) => {
      const rev = publishedRevs.get(w.revisionId)!;
      const event = events.get(rev.eventId)!;
      const entry = entryMap.get(w.entryId)!;
      const dept = depts.get(entry.departmentId);
      const members = entry.memberStudentIds
        .map((sid) => students.get(sid))
        .filter((s): s is Student => Boolean(s));

      return {
        winner: w,
        revision: rev,
        event,
        entry,
        department: dept,
        members,
        individualPoints: getIndividualPoints(w.position),
        departmentPoints: getDepartmentPoints(event.participationType, w.position),
      };
    });
}

function getEventResultStatus(eventId: string): 'none' | 'published' | 'withdrawn' {
  const revs = previewState.revisions.filter((r) => r.eventId === eventId);
  if (revs.some((r) => r.status === 'published')) return 'published';
  if (revs.some((r) => r.status === 'recalled')) return 'withdrawn';
  return 'none';
}

function isEntryUsedInPublishedHistory(entryId: string): boolean {
  const revIds = new Set(
    previewState.revisions
      .filter((r) => r.status === 'published' || r.status === 'recalled' || r.status === 'superseded')
      .map((r) => r.id),
  );
  return previewState.winners.some((w) => w.entryId === entryId && revIds.has(w.revisionId));
}

function validateEntryMembership(
  event: FestivalEvent,
  departmentId: string,
  memberStudentIds: string[],
  existingStudents: Map<string, Student>,
  existingDepts: Map<string, Department>,
): void {
  if (!existingDepts.has(departmentId)) {
    throw new AppError(422, 'INVALID_DEPARTMENT', 'The selected department does not exist.');
  }

  const uniqueIds = new Set(memberStudentIds);
  if (uniqueIds.size !== memberStudentIds.length) {
    throw new AppError(422, 'DUPLICATE_MEMBER', 'Duplicate students are not allowed in the same entry.');
  }

  if (event.participationType === 'individual' && memberStudentIds.length !== 1) {
    throw new AppError(422, 'INVALID_MEMBER_COUNT', 'An individual event entry must contain exactly one student.');
  }

  if (event.participationType === 'group' && memberStudentIds.length < 1) {
    throw new AppError(422, 'INVALID_MEMBER_COUNT', 'A group event entry must contain at least one student.');
  }

  for (const sid of memberStudentIds) {
    const student = existingStudents.get(sid);
    if (!student || !student.isActive) {
      throw new AppError(422, 'INVALID_STUDENT', 'All entry members must be active student profiles.');
    }
    // Safe policy (backend.md Section 4.5): all winning group members must belong to the same department
    if (student.departmentId !== departmentId) {
      throw new AppError(
        422,
        'CROSS_DEPARTMENT_GROUP',
        `Student "${student.fullName}" belongs to a different department than the entry's representing department.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Service implementation
// ---------------------------------------------------------------------------

export const festivalService = {
  // ---- Health & Admins ----
  async listAdmins(): Promise<AdminProfile[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('admin_profiles')
        .select('user_id, display_name, role, is_active, created_at, updated_at')
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data || []).map((r) => ({
        userId: r.user_id,
        displayName: r.display_name,
        role: r.role as AdminRole,
        isActive: r.is_active,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
    }
    return [...previewState.admins];
  },

  async createAdmin(
    input: { email: string; displayName: string; role: AdminRole },
    actor: AdminProfile,
    requestId: string,
  ): Promise<AdminProfile> {
    const now = nowIso();
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data: invited, error: inviteErr } = await supabase.auth.admin.inviteUserByEmail(input.email);
      if (inviteErr || !invited.user) {
        throw new AppError(422, 'INVITE_FAILED', inviteErr?.message || 'Unable to invite administrator account.');
      }
      const { error: profErr } = await supabase.from('admin_profiles').insert({
        user_id: invited.user.id,
        display_name: input.displayName,
        role: input.role,
        is_active: true,
      });
      if (profErr) throw profErr;
      const profile: AdminProfile = {
        userId: invited.user.id,
        displayName: input.displayName,
        email: input.email,
        role: input.role,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await recordAudit({ actor, action: 'admin.create', entityType: 'admin_profile', entityId: profile.userId, requestId, afterData: { displayName: input.displayName, role: input.role } });
      return profile;
    }

    const profile: AdminProfile = {
      userId: uid(),
      displayName: input.displayName,
      email: input.email,
      role: input.role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    previewState.admins.push(profile);
    await recordAudit({ actor, action: 'admin.create', entityType: 'admin_profile', entityId: profile.userId, requestId, afterData: { displayName: input.displayName, role: input.role } });
    return profile;
  },

  async updateAdmin(
    userId: string,
    input: { displayName?: string; role?: AdminRole; isActive?: boolean },
    actor: AdminProfile,
    requestId: string,
  ): Promise<AdminProfile> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const updates: Record<string, unknown> = {};
      if (input.displayName !== undefined) updates.display_name = input.displayName;
      if (input.role !== undefined) updates.role = input.role;
      if (input.isActive !== undefined) updates.is_active = input.isActive;
      const { data, error } = await supabase
        .from('admin_profiles')
        .update(updates)
        .eq('user_id', userId)
        .select('user_id, display_name, role, is_active, created_at, updated_at')
        .maybeSingle();
      if (error || !data) throw new AppError(404, 'NOT_FOUND', 'Administrator profile not found.');
      await recordAudit({ actor, action: 'admin.update', entityType: 'admin_profile', entityId: userId, requestId, afterData: updates });
      return {
        userId: data.user_id,
        displayName: data.display_name,
        role: data.role as AdminRole,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    }

    const target = previewState.admins.find((a) => a.userId === userId);
    if (!target) throw new AppError(404, 'NOT_FOUND', 'Administrator profile not found.');
    const before = { role: target.role, isActive: target.isActive, displayName: target.displayName };
    if (input.displayName !== undefined) target.displayName = input.displayName;
    if (input.role !== undefined) target.role = input.role;
    if (input.isActive !== undefined) target.isActive = input.isActive;
    target.updatedAt = nowIso();
    await recordAudit({ actor, action: 'admin.update', entityType: 'admin_profile', entityId: userId, requestId, beforeData: before, afterData: { role: target.role, isActive: target.isActive } });
    return { ...target };
  },

  // ---- Departments ----
  async listDepartments(includeInactive = false): Promise<Department[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      let query = supabase
        .from('departments')
        .select('id, code, name, display_order, is_active, created_at, updated_at')
        .order('display_order', { ascending: true })
        .order('name', { ascending: true });
      if (!includeInactive) query = query.eq('is_active', true);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []).map((d) => ({
        id: d.id,
        code: d.code,
        name: d.name,
        displayOrder: d.display_order,
        isActive: d.is_active,
        createdAt: d.created_at,
        updatedAt: d.updated_at,
      }));
    }

    return previewState.departments
      .filter((d) => includeInactive || d.isActive)
      .sort((a, b) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name));
  },

  async createDepartment(
    input: { code: string; name: string; displayOrder: number },
    actor: AdminProfile,
    requestId: string,
  ): Promise<Department> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('departments')
        .insert({ code: input.code, name: input.name, display_order: input.displayOrder })
        .select('id, code, name, display_order, is_active, created_at, updated_at')
        .single();
      if (error) throw error;
      const dept: Department = {
        id: data.id,
        code: data.code,
        name: data.name,
        displayOrder: data.display_order,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
      await recordAudit({ actor, action: 'department.create', entityType: 'department', entityId: dept.id, requestId, afterData: { code: dept.code, name: dept.name } });
      return dept;
    }

    if (previewState.departments.some((d) => d.code.toLowerCase() === input.code.toLowerCase() || d.name.toLowerCase() === input.name.toLowerCase())) {
      throw new AppError(409, 'DUPLICATE_DEPARTMENT', 'A department with this code or name already exists.');
    }
    const now = nowIso();
    const dept: Department = {
      id: uid(),
      code: input.code,
      name: input.name,
      displayOrder: input.displayOrder,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    previewState.departments.push(dept);
    await recordAudit({ actor, action: 'department.create', entityType: 'department', entityId: dept.id, requestId, afterData: { code: dept.code, name: dept.name } });
    return dept;
  },

  async updateDepartment(
    id: string,
    input: { code?: string; name?: string; displayOrder?: number; isActive?: boolean },
    actor: AdminProfile,
    requestId: string,
  ): Promise<Department> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const updates: Record<string, unknown> = {};
      if (input.code !== undefined) updates.code = input.code;
      if (input.name !== undefined) updates.name = input.name;
      if (input.displayOrder !== undefined) updates.display_order = input.displayOrder;
      if (input.isActive !== undefined) updates.is_active = input.isActive;
      const { data, error } = await supabase
        .from('departments')
        .update(updates)
        .eq('id', id)
        .select('id, code, name, display_order, is_active, created_at, updated_at')
        .maybeSingle();
      if (error || !data) throw new AppError(404, 'NOT_FOUND', 'Department not found.');
      await recordAudit({ actor, action: 'department.update', entityType: 'department', entityId: id, requestId, afterData: updates });
      return {
        id: data.id,
        code: data.code,
        name: data.name,
        displayOrder: data.display_order,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    }

    const dept = previewState.departments.find((d) => d.id === id);
    if (!dept) throw new AppError(404, 'NOT_FOUND', 'Department not found.');
    const before = { code: dept.code, name: dept.name, isActive: dept.isActive };
    if (input.code !== undefined) dept.code = input.code;
    if (input.name !== undefined) dept.name = input.name;
    if (input.displayOrder !== undefined) dept.displayOrder = input.displayOrder;
    if (input.isActive !== undefined) dept.isActive = input.isActive;
    dept.updatedAt = nowIso();
    await recordAudit({ actor, action: 'department.update', entityType: 'department', entityId: id, requestId, beforeData: before, afterData: { code: dept.code, name: dept.name, isActive: dept.isActive } });
    return { ...dept };
  },

  // ---- Students ----
  async listStudents(filters: {
    q?: string;
    departmentId?: string;
    year?: StudentYear;
    gender?: StudentGender;
    isActive?: boolean;
    includePrivate?: boolean;
  }): Promise<Student[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      let query = supabase
        .from('students')
        .select('id, student_code, full_name, department_id, year, gender, is_active, created_at, updated_at, departments(name)')
        .order('full_name', { ascending: true });
      if (filters.departmentId) query = query.eq('department_id', filters.departmentId);
      if (filters.year) query = query.eq('year', filters.year);
      if (filters.gender) query = query.eq('gender', filters.gender);
      if (filters.isActive !== undefined) query = query.eq('is_active', filters.isActive);
      else if (!filters.includePrivate) query = query.eq('is_active', true);
      if (filters.q) {
        const cleanQ = filters.q.replace(/[%_]/g, '').trim();
        if (cleanQ) query = query.ilike('full_name', `%${cleanQ}%`);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []).map((s) => ({
        id: s.id,
        studentCode: filters.includePrivate ? s.student_code : null,
        fullName: s.full_name,
        departmentId: s.department_id,
        departmentName: (s.departments as unknown as { name: string } | null)?.name,
        year: s.year as StudentYear,
        gender: s.gender as StudentGender,
        isActive: s.is_active,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      }));
    }

    const depts = getDeptMap();
    const qLower = filters.q?.trim().toLowerCase() || '';
    return previewState.students
      .filter((s) => {
        if (filters.departmentId && s.departmentId !== filters.departmentId) return false;
        if (filters.year && s.year !== filters.year) return false;
        if (filters.gender && s.gender !== filters.gender) return false;
        if (filters.isActive !== undefined && s.isActive !== filters.isActive) return false;
        if (!filters.includePrivate && !s.isActive) return false;
        if (qLower) {
          const matchesName = s.fullName.toLowerCase().includes(qLower);
          const matchesCode = filters.includePrivate && (s.studentCode?.toLowerCase().includes(qLower) ?? false);
          if (!matchesName && !matchesCode) return false;
        }
        return true;
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName))
      .map((s) => ({
        ...s,
        studentCode: filters.includePrivate ? s.studentCode : null,
        departmentName: depts.get(s.departmentId)?.name || 'Unknown Department',
      }));
  },

  async getStudentById(id: string, includePrivate = false): Promise<Student> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('students')
        .select('id, student_code, full_name, department_id, year, gender, is_active, created_at, updated_at, departments(name)')
        .eq('id', id)
        .maybeSingle();
      if (error || !data) throw new AppError(404, 'NOT_FOUND', 'Student profile not found.');
      return {
        id: data.id,
        studentCode: includePrivate ? data.student_code : null,
        fullName: data.full_name,
        departmentId: data.department_id,
        departmentName: (data.departments as unknown as { name: string } | null)?.name,
        year: data.year as StudentYear,
        gender: data.gender as StudentGender,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    }

    const s = previewState.students.find((x) => x.id === id);
    if (!s) throw new AppError(404, 'NOT_FOUND', 'Student profile not found.');
    return {
      ...s,
      studentCode: includePrivate ? s.studentCode : null,
      departmentName: getDeptMap().get(s.departmentId)?.name,
    };
  },

  async getPublicStudentProfile(id: string): Promise<PublicStudentProfile> {
    const student = previewState.students.find((s) => s.id === id && s.isActive);
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data: s, error } = await supabase
        .from('students')
        .select('id, full_name, year, department_id, departments(id, name, code)')
        .eq('id', id)
        .eq('is_active', true)
        .maybeSingle();
      if (error || !s) throw new AppError(404, 'NOT_FOUND', 'Student profile not found.');
      const { data: memberRows } = await supabase
        .from('event_entry_members')
        .select('entry_id')
        .eq('student_id', id);
      const entryIds = (memberRows || []).map((m) => m.entry_id);
      let achievements: PublicStudentProfile['achievements'] = [];
      if (entryIds.length > 0) {
        const { data: winRows } = await supabase
          .from('active_published_winners')
          .select('event_id, event_name, participation_type, stage_type, position, individual_points, entry_label, department_id, entry_id, published_at, departments(name)')
          .in('entry_id', entryIds);
        achievements = (winRows || []).map((w) => ({
          eventId: w.event_id,
          eventName: w.event_name,
          participationType: w.participation_type,
          stageType: w.stage_type,
          position: w.position as 1 | 2 | 3,
          individualPoints: w.individual_points,
          entryLabel: w.entry_label,
          departmentName: (w.departments as unknown as { name: string } | null)?.name || '',
          members: [],
          publishedAt: w.published_at,
        }));
      }
      const deptObj = s.departments as unknown as { id: string; name: string; code: string };
      return {
        id: s.id,
        fullName: s.full_name,
        department: deptObj,
        year: s.year as StudentYear,
        achievements,
        totalIndividualPoints: achievements.reduce((sum, a) => sum + a.individualPoints, 0),
      };
    }

    if (!student) throw new AppError(404, 'NOT_FOUND', 'Student profile not found.');
    const dept = getDeptMap().get(student.departmentId)!;
    const activeWinners = getActiveWinnersPreview();
    const achievements = activeWinners
      .filter((aw) => aw.entry.memberStudentIds.includes(student.id))
      .map((aw) => ({
        eventId: aw.event.id,
        eventName: aw.event.name,
        participationType: aw.event.participationType,
        stageType: aw.event.stageType,
        position: aw.winner.position,
        individualPoints: aw.individualPoints,
        entryLabel: aw.entry.entryLabel,
        departmentName: aw.department?.name || dept.name,
        members: aw.members.map((m) => m.fullName),
        publishedAt: aw.revision.publishedAt,
      }));

    return {
      id: student.id,
      fullName: student.fullName,
      department: { id: dept.id, name: dept.name, code: dept.code },
      year: student.year,
      achievements,
      totalIndividualPoints: achievements.reduce((sum, a) => sum + a.individualPoints, 0),
    };
  },

  async createStudent(
    input: { fullName: string; studentCode?: string | null; departmentId: string; year: StudentYear; gender: StudentGender },
    actor: AdminProfile,
    requestId: string,
  ): Promise<{ student: Student; duplicateWarning: Student[] }> {
    const existingList = await this.listStudents({
      departmentId: input.departmentId,
      year: input.year,
      includePrivate: true,
    });
    const duplicateWarning = existingList.filter(
      (s) => s.fullName.trim().toLowerCase() === input.fullName.trim().toLowerCase(),
    );

    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('students')
        .insert({
          full_name: input.fullName,
          student_code: input.studentCode || null,
          department_id: input.departmentId,
          year: input.year,
          gender: input.gender,
        })
        .select('id, student_code, full_name, department_id, year, gender, is_active, created_at, updated_at, departments(name)')
        .single();
      if (error) throw error;
      const student: Student = {
        id: data.id,
        studentCode: data.student_code,
        fullName: data.full_name,
        departmentId: data.department_id,
        departmentName: (data.departments as unknown as { name: string } | null)?.name,
        year: data.year as StudentYear,
        gender: data.gender as StudentGender,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
      await recordAudit({ actor, action: 'student.create', entityType: 'student', entityId: student.id, requestId, afterData: { fullName: student.fullName, departmentId: student.departmentId, year: student.year } });
      return { student, duplicateWarning };
    }

    const dept = getDeptMap().get(input.departmentId);
    if (!dept) throw new AppError(422, 'INVALID_DEPARTMENT', 'Selected department does not exist.');
    if (input.studentCode && previewState.students.some((s) => s.studentCode && s.studentCode.toLowerCase() === input.studentCode!.toLowerCase())) {
      throw new AppError(409, 'DUPLICATE_STUDENT_CODE', 'A student with this register code already exists.');
    }

    const now = nowIso();
    const student: Student = {
      id: uid(),
      studentCode: input.studentCode || null,
      fullName: input.fullName,
      departmentId: input.departmentId,
      departmentName: dept.name,
      year: input.year,
      gender: input.gender,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    previewState.students.push(student);
    await recordAudit({ actor, action: 'student.create', entityType: 'student', entityId: student.id, requestId, afterData: { fullName: student.fullName, departmentId: student.departmentId, year: student.year } });
    return { student, duplicateWarning };
  },

  async updateStudent(
    id: string,
    input: { fullName?: string; studentCode?: string | null; departmentId?: string; year?: StudentYear; gender?: StudentGender; isActive?: boolean },
    actor: AdminProfile,
    requestId: string,
  ): Promise<Student> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const updates: Record<string, unknown> = {};
      if (input.fullName !== undefined) updates.full_name = input.fullName;
      if (input.studentCode !== undefined) updates.student_code = input.studentCode;
      if (input.departmentId !== undefined) updates.department_id = input.departmentId;
      if (input.year !== undefined) updates.year = input.year;
      if (input.gender !== undefined) updates.gender = input.gender;
      if (input.isActive !== undefined) updates.is_active = input.isActive;
      const { data, error } = await supabase
        .from('students')
        .update(updates)
        .eq('id', id)
        .select('id, student_code, full_name, department_id, year, gender, is_active, created_at, updated_at, departments(name)')
        .maybeSingle();
      if (error || !data) throw new AppError(404, 'NOT_FOUND', 'Student not found.');
      await recordAudit({ actor, action: 'student.update', entityType: 'student', entityId: id, requestId, afterData: updates });
      return {
        id: data.id,
        studentCode: data.student_code,
        fullName: data.full_name,
        departmentId: data.department_id,
        departmentName: (data.departments as unknown as { name: string } | null)?.name,
        year: data.year as StudentYear,
        gender: data.gender as StudentGender,
        isActive: data.is_active,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
      };
    }

    const s = previewState.students.find((x) => x.id === id);
    if (!s) throw new AppError(404, 'NOT_FOUND', 'Student not found.');
    const before = { fullName: s.fullName, departmentId: s.departmentId, year: s.year, gender: s.gender, isActive: s.isActive };
    if (input.fullName !== undefined) s.fullName = input.fullName;
    if (input.studentCode !== undefined) s.studentCode = input.studentCode;
    if (input.departmentId !== undefined) {
      if (!getDeptMap().has(input.departmentId)) throw new AppError(422, 'INVALID_DEPARTMENT', 'Department not found.');
      s.departmentId = input.departmentId;
    }
    if (input.year !== undefined) s.year = input.year;
    if (input.gender !== undefined) s.gender = input.gender;
    if (input.isActive !== undefined) s.isActive = input.isActive;
    s.updatedAt = nowIso();
    await recordAudit({ actor, action: 'student.update', entityType: 'student', entityId: id, requestId, beforeData: before, afterData: { fullName: s.fullName, departmentId: s.departmentId, year: s.year, isActive: s.isActive } });
    return { ...s, departmentName: getDeptMap().get(s.departmentId)?.name };
  },

  // ---- Events ----
  async listEvents(includeInactive = false): Promise<FestivalEvent[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      let query = supabase
        .from('events')
        .select('id, code, name, participation_type, stage_type, description, is_active, source_type, external_source_id, created_at, updated_at')
        .order('stage_type', { ascending: true })
        .order('name', { ascending: true });
      if (!includeInactive) query = query.eq('is_active', true);
      const { data, error } = await query;
      if (error) throw error;
      const { data: revData } = await supabase.from('result_revisions').select('event_id, status').in('status', ['published', 'recalled']);
      const statusMap = new Map<string, 'published' | 'withdrawn'>();
      for (const r of revData || []) {
        if (r.status === 'published') statusMap.set(r.event_id, 'published');
        else if (!statusMap.has(r.event_id)) statusMap.set(r.event_id, 'withdrawn');
      }
      return (data || []).map((e) => ({
        id: e.id,
        code: e.code,
        name: e.name,
        participationType: e.participation_type,
        stageType: e.stage_type,
        description: e.description,
        isActive: e.is_active,
        sourceType: e.source_type,
        externalSourceId: e.external_source_id,
        resultStatus: statusMap.get(e.id) || 'none',
        createdAt: e.created_at,
        updatedAt: e.updated_at,
      }));
    }

    return previewState.events
      .filter((e) => includeInactive || e.isActive)
      .sort((a, b) => a.stageType.localeCompare(b.stageType) || a.name.localeCompare(b.name))
      .map((e) => ({ ...e, resultStatus: getEventResultStatus(e.id) }));
  },

  async getPublicEventDetail(eventId: string): Promise<PublicEventDetail> {
    if (isSupabaseConfigured()) return supabaseOps.getPublicEventDetail(eventId);
    const event = previewState.events.find((e) => e.id === eventId && e.isActive);
    if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    const publishedRev = previewState.revisions.find((r) => r.eventId === eventId && r.status === 'published');
    const recalledRev = previewState.revisions.find((r) => r.eventId === eventId && r.status === 'recalled');

    if (publishedRev) {
      const posterData = await this.getPosterDataByRevision(publishedRev.id);
      return {
        id: event.id,
        code: event.code,
        name: event.name,
        participationType: event.participationType,
        stageType: event.stageType,
        description: event.description,
        resultStatus: 'published',
        publishedResult: posterData,
        withdrawalNotice: null,
      };
    }

    if (recalledRev) {
      return {
        id: event.id,
        code: event.code,
        name: event.name,
        participationType: event.participationType,
        stageType: event.stageType,
        description: event.description,
        resultStatus: 'withdrawn',
        publishedResult: null,
        withdrawalNotice: 'Result temporarily withdrawn for verification.',
      };
    }

    return {
      id: event.id,
      code: event.code,
      name: event.name,
      participationType: event.participationType,
      stageType: event.stageType,
      description: event.description,
      resultStatus: 'none',
      publishedResult: null,
      withdrawalNotice: null,
    };
  },

  async createEvent(
    input: { code?: string | null; name: string; participationType: 'individual' | 'group'; stageType: 'onstage' | 'offstage'; description?: string | null },
    actor: AdminProfile,
    requestId: string,
  ): Promise<FestivalEvent> {
    const now = nowIso();
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('events')
        .insert({
          code: input.code || null,
          name: input.name,
          participation_type: input.participationType,
          stage_type: input.stageType,
          description: input.description || null,
          source_type: 'manual',
        })
        .select('*')
        .single();
      if (error) throw error;
      if (input.code && previewState.events.some((e) => e.code && e.code.toLowerCase() === input.code!.toLowerCase())) {
      throw new AppError(409, 'DUPLICATE_EVENT_CODE', 'An event with this code already exists.');
    }

    const ev: FestivalEvent = {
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
      await recordAudit({ actor, action: 'event.create', entityType: 'event', entityId: ev.id, requestId, afterData: { name: ev.name, participationType: ev.participationType, stageType: ev.stageType } });
      return ev;
    }

    if (input.code && previewState.events.some((e) => e.code && e.code.toLowerCase() === input.code!.toLowerCase())) {
      throw new AppError(409, 'DUPLICATE_EVENT_CODE', 'An event with this code already exists.');
    }

    const ev: FestivalEvent = {
      id: uid(),
      code: input.code || null,
      name: input.name,
      participationType: input.participationType,
      stageType: input.stageType,
      description: input.description || null,
      isActive: true,
      sourceType: 'manual',
      externalSourceId: null,
      resultStatus: 'none',
      createdAt: now,
      updatedAt: now,
    };
    previewState.events.push(ev);
    await recordAudit({ actor, action: 'event.create', entityType: 'event', entityId: ev.id, requestId, afterData: { name: ev.name, participationType: ev.participationType, stageType: ev.stageType } });
    return ev;
  },

  async updateEvent(
    id: string,
    input: { code?: string | null; name?: string; participationType?: 'individual' | 'group'; stageType?: 'onstage' | 'offstage'; description?: string | null; isActive?: boolean },
    actor: AdminProfile,
    requestId: string,
  ): Promise<FestivalEvent> {
    if (isSupabaseConfigured()) {
      const updated = await supabaseOps.updateEvent(id, input);
      await recordAudit({ actor, action: 'event.update', entityType: 'event', entityId: id, requestId, afterData: input as Record<string, unknown> });
      return updated;
    }
    const ev = previewState.events.find((e) => e.id === id);
    if (!ev) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    const before = { name: ev.name, participationType: ev.participationType, stageType: ev.stageType, isActive: ev.isActive };
    if (input.code !== undefined) ev.code = input.code;
    if (input.name !== undefined) ev.name = input.name;
    if (input.participationType !== undefined) ev.participationType = input.participationType;
    if (input.stageType !== undefined) ev.stageType = input.stageType;
    if (input.description !== undefined) ev.description = input.description;
    if (input.isActive !== undefined) ev.isActive = input.isActive;
    ev.updatedAt = nowIso();
    await recordAudit({ actor, action: 'event.update', entityType: 'event', entityId: id, requestId, beforeData: before, afterData: { name: ev.name, isActive: ev.isActive } });
    return { ...ev, resultStatus: getEventResultStatus(ev.id) };
  },

  validateEventsImport(rows: Array<{ sourceId: string; code?: string | null; name: string; participationType: 'individual' | 'group'; stageType: 'onstage' | 'offstage'; description?: string | null }>) {
    const seen = new Set<string>();
    const existingBySource = new Map(
      previewState.events.filter((e) => e.externalSourceId).map((e) => [e.externalSourceId!, e]),
    );
    const report = rows.map((row, idx) => {
      if (seen.has(row.sourceId)) {
        return { row: idx + 1, sourceId: row.sourceId, name: row.name, action: 'invalid' as const, message: 'Duplicate sourceId within upload file.' };
      }
      seen.add(row.sourceId);
      const existing = existingBySource.get(row.sourceId);
      if (existing) {
        return { row: idx + 1, sourceId: row.sourceId, name: row.name, action: 'existing' as const, message: `Matches existing event "${existing.name}".` };
      }
      return { row: idx + 1, sourceId: row.sourceId, name: row.name, action: 'insert' as const, message: 'Ready to insert.' };
    });
    return {
      totalRows: rows.length,
      toInsert: report.filter((r) => r.action === 'insert').length,
      existing: report.filter((r) => r.action === 'existing').length,
      invalid: report.filter((r) => r.action === 'invalid').length,
      rows: report,
    };
  },

  async importEvents(
    rows: Array<{ sourceId: string; code?: string | null; name: string; participationType: 'individual' | 'group'; stageType: 'onstage' | 'offstage'; description?: string | null }>,
    updateExisting: boolean,
    actor: AdminProfile,
    requestId: string,
  ) {
    const validation = this.validateEventsImport(rows);
    if (validation.invalid > 0) {
      throw new AppError(422, 'IMPORT_VALIDATION_FAILED', 'Resolve duplicate or invalid rows before importing.');
    }
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const now = nowIso();

    for (const row of rows) {
      const existing = previewState.events.find((e) => e.externalSourceId === row.sourceId);
      if (existing) {
        if (updateExisting) {
          existing.name = row.name;
          existing.code = row.code ?? existing.code;
          existing.participationType = row.participationType;
          existing.stageType = row.stageType;
          existing.description = row.description ?? existing.description;
          existing.updatedAt = now;
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        previewState.events.push({
          id: uid(),
          code: row.code || null,
          name: row.name,
          participationType: row.participationType,
          stageType: row.stageType,
          description: row.description || null,
          isActive: true,
          sourceType: 'json_import',
          externalSourceId: row.sourceId,
          createdAt: now,
          updatedAt: now,
        });
        inserted += 1;
      }
    }

    const job = {
      id: uid(),
      importType: 'events' as const,
      fileName: 'events-import.json',
      status: 'completed' as const,
      totalRows: rows.length,
      insertedRows: inserted,
      updatedRows: updated,
      skippedRows: skipped,
      createdBy: actor.userId,
      createdAt: now,
      completedAt: now,
    };
    previewState.importJobs.unshift(job);
    await recordAudit({ actor, action: 'events.import', entityType: 'import_job', entityId: job.id, requestId, afterData: { total: rows.length, inserted, updated, skipped } });
    return job;
  },

  // ---- Entries ----
  listEventEntries(eventId: string): EventEntry[] {
    return assertPreviewSafe(() =>
      previewState.entries
        .filter((e) => e.eventId === eventId)
        .map(hydrateEntry),
    );
  },

  getEntryById(entryId: string): EventEntry {
    const raw = previewState.entries.find((e) => e.id === entryId);
    if (!raw) throw new AppError(404, 'NOT_FOUND', 'Event entry not found.');
    return hydrateEntry(raw);
  },

  async createEventEntry(
    eventId: string,
    input: { entryLabel?: string | null; departmentId: string; memberStudentIds: string[] },
    actor: AdminProfile,
    requestId: string,
  ): Promise<EventEntry> {
    if (isSupabaseConfigured()) {
      const entry = await supabaseOps.createEventEntry(eventId, input, actor);
      await recordAudit({ actor, action: 'entry.create', entityType: 'event_entry', entityId: entry.id, requestId, afterData: { eventId, departmentId: input.departmentId, memberCount: input.memberStudentIds.length } });
      return entry;
    }
    const event = getEventMap().get(eventId);
    if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    validateEntryMembership(event, input.departmentId, input.memberStudentIds, getStudentMap(), getDeptMap());

    // Enforce backend.md Section 6.6: student should not be entered twice in the same event
    for (const existing of previewState.entries) {
      if (existing.eventId !== eventId) continue;
      const overlap = input.memberStudentIds.find((sid) => existing.memberStudentIds.includes(sid));
      if (overlap) {
        const studentName = getStudentMap().get(overlap)?.fullName || overlap;
        throw new AppError(409, 'DUPLICATE_EVENT_ENTRY', `Student "${studentName}" is already registered in another entry for this event.`);
      }
    }

    const raw: RawEventEntry = {
      id: uid(),
      eventId,
      entryLabel: input.entryLabel || null,
      departmentId: input.departmentId,
      memberStudentIds: [...input.memberStudentIds],
      createdAt: nowIso(),
      createdBy: actor.userId,
    };
    previewState.entries.push(raw);
    await recordAudit({ actor, action: 'entry.create', entityType: 'event_entry', entityId: raw.id, requestId, afterData: { eventId, departmentId: raw.departmentId, memberCount: raw.memberStudentIds.length } });
    return hydrateEntry(raw);
  },

  async updateEventEntry(
    entryId: string,
    input: { entryLabel?: string | null; departmentId?: string },
    actor: AdminProfile,
    requestId: string,
  ): Promise<EventEntry> {
    const raw = previewState.entries.find((e) => e.id === entryId);
    if (!raw) throw new AppError(404, 'NOT_FOUND', 'Event entry not found.');
    if (isEntryUsedInPublishedHistory(entryId)) {
      throw new AppError(409, 'ENTRY_LOCKED', 'Entries referenced by published result history cannot be edited. Create a new entry for corrections.');
    }
    if (input.departmentId) {
      const event = getEventMap().get(raw.eventId)!;
      validateEntryMembership(event, input.departmentId, raw.memberStudentIds, getStudentMap(), getDeptMap());
      raw.departmentId = input.departmentId;
    }
    if (input.entryLabel !== undefined) raw.entryLabel = input.entryLabel;
    await recordAudit({ actor, action: 'entry.update', entityType: 'event_entry', entityId: raw.id, requestId });
    return hydrateEntry(raw);
  },

  async replaceEntryMembers(
    entryId: string,
    memberStudentIds: string[],
    actor: AdminProfile,
    requestId: string,
  ): Promise<EventEntry> {
    const raw = previewState.entries.find((e) => e.id === entryId);
    if (!raw) throw new AppError(404, 'NOT_FOUND', 'Event entry not found.');
    if (isEntryUsedInPublishedHistory(entryId)) {
      throw new AppError(409, 'ENTRY_LOCKED', 'Entries referenced by published result history cannot be modified.');
    }
    const event = getEventMap().get(raw.eventId)!;
    validateEntryMembership(event, raw.departmentId, memberStudentIds, getStudentMap(), getDeptMap());
    for (const existing of previewState.entries) {
      if (existing.eventId !== raw.eventId || existing.id === entryId) continue;
      const overlap = memberStudentIds.find((sid) => existing.memberStudentIds.includes(sid));
      if (overlap) {
        const studentName = getStudentMap().get(overlap)?.fullName || overlap;
        throw new AppError(409, 'DUPLICATE_EVENT_ENTRY', `Student "${studentName}" is already registered in another entry for this event.`);
      }
    }
    raw.memberStudentIds = [...memberStudentIds];
    await recordAudit({ actor, action: 'entry.replace_members', entityType: 'event_entry', entityId: raw.id, requestId, afterData: { memberCount: memberStudentIds.length } });
    return hydrateEntry(raw);
  },

  async deleteUnusedEntry(entryId: string, actor: AdminProfile, requestId: string): Promise<void> {
    const idx = previewState.entries.findIndex((e) => e.id === entryId);
    if (idx === -1) throw new AppError(404, 'NOT_FOUND', 'Event entry not found.');
    if (previewState.winners.some((w) => w.entryId === entryId)) {
      throw new AppError(409, 'ENTRY_IN_USE', 'Cannot remove an entry referenced by a result revision.');
    }
    previewState.entries.splice(idx, 1);
    await recordAudit({ actor, action: 'entry.delete', entityType: 'event_entry', entityId: entryId, requestId });
  },

  // ---- Result Revisions, Validation, Publication, Recall, Correction ----
  listEventRevisions(eventId: string): ResultRevision[] {
    return previewState.revisions
      .filter((r) => r.eventId === eventId)
      .sort((a, b) => b.revisionNumber - a.revisionNumber)
      .map(hydrateRevision);
  },

  getRevisionById(revisionId: string): ResultRevision {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    return hydrateRevision(rev);
  },

  async createDraftRevision(
    eventId: string,
    input: { notes?: string | null; winners?: Array<{ position: 1 | 2 | 3; entryId: string }> },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const event = getEventMap().get(eventId);
    if (!event) throw new AppError(404, 'NOT_FOUND', 'Event not found.');
    const existingNums = previewState.revisions
      .filter((r) => r.eventId === eventId)
      .map((r) => r.revisionNumber);
    const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
    const now = nowIso();

    const rev: RawResultRevision = {
      id: uid(),
      eventId,
      revisionNumber: nextNum,
      status: 'draft',
      notes: input.notes || null,
      createdBy: actor.userId,
      publishedBy: null,
      publishedAt: null,
      recalledBy: null,
      recalledAt: null,
      recallReasonCode: null,
      recallJustification: null,
      supersedesRevisionId: null,
      createdAt: now,
      updatedAt: now,
    };
    previewState.revisions.push(rev);

    if (input.winners && input.winners.length > 0) {
      await this.replaceDraftWinners(rev.id, input.winners, actor, requestId);
    }

    await recordAudit({ actor, action: 'result.create_draft', entityType: 'result_revision', entityId: rev.id, requestId, afterData: { eventId, revisionNumber: nextNum } });
    return hydrateRevision(rev);
  },

  async updateDraftRevision(revisionId: string, notes: string | null | undefined, actor: AdminProfile, requestId: string): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    if (rev.status !== 'draft') throw new AppError(409, 'NOT_DRAFT', 'Only draft revisions can be edited.');
    if (notes !== undefined) rev.notes = notes;
    rev.updatedAt = nowIso();
    await recordAudit({ actor, action: 'result.update_draft', entityType: 'result_revision', entityId: rev.id, requestId });
    return hydrateRevision(rev);
  },

  async replaceDraftWinners(
    revisionId: string,
    winners: Array<{ position: 1 | 2 | 3; entryId: string }>,
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    if (rev.status !== 'draft') throw new AppError(409, 'NOT_DRAFT', 'Only draft revisions can have winners replaced.');

    const seenEntries = new Set<string>();
    for (const w of winners) {
      if (seenEntries.has(w.entryId)) {
        throw new AppError(422, 'DUPLICATE_WINNER_ENTRY', 'The same entry cannot appear twice in one result revision.');
      }
      const entry = previewState.entries.find((e) => e.id === w.entryId);
      if (!entry || entry.eventId !== rev.eventId) {
        throw new AppError(422, 'INVALID_ENTRY', 'Winner entry does not belong to this event.');
      }
      seenEntries.add(w.entryId);
    }

    previewState.winners = previewState.winners.filter((w) => w.revisionId !== revisionId);
    const now = nowIso();
    for (const w of winners) {
      previewState.winners.push({
        id: uid(),
        revisionId,
        entryId: w.entryId,
        position: w.position,
        createdAt: now,
      });
    }
    rev.updatedAt = now;
    await recordAudit({ actor, action: 'result.replace_winners', entityType: 'result_revision', entityId: revisionId, requestId, afterData: { winnerCount: winners.length } });
    return hydrateRevision(rev);
  },

  async addDraftWinner(
    revisionId: string,
    input: { position: 1 | 2 | 3; entryId: string },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    if (rev.status !== 'draft') throw new AppError(409, 'NOT_DRAFT', 'Only draft revisions can be modified.');
    const entry = previewState.entries.find((e) => e.id === input.entryId);
    if (!entry || entry.eventId !== rev.eventId) {
      throw new AppError(422, 'INVALID_ENTRY', 'Entry does not belong to this event.');
    }
    if (previewState.winners.some((w) => w.revisionId === revisionId && w.entryId === input.entryId)) {
      throw new AppError(409, 'DUPLICATE_WINNER_ENTRY', 'This entry is already listed in the revision.');
    }
    previewState.winners.push({
      id: uid(),
      revisionId,
      entryId: input.entryId,
      position: input.position,
      createdAt: nowIso(),
    });
    rev.updatedAt = nowIso();
    await recordAudit({ actor, action: 'result.add_winner', entityType: 'result_revision', entityId: revisionId, requestId, afterData: input });
    return hydrateRevision(rev);
  },

  async updateDraftWinner(
    revisionId: string,
    winnerId: string,
    position: 1 | 2 | 3,
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev || rev.status !== 'draft') throw new AppError(409, 'NOT_DRAFT', 'Only draft revision winners can be edited.');
    const winner = previewState.winners.find((w) => w.id === winnerId && w.revisionId === revisionId);
    if (!winner) throw new AppError(404, 'NOT_FOUND', 'Winner entry not found.');
    winner.position = position;
    rev.updatedAt = nowIso();
    await recordAudit({ actor, action: 'result.update_winner', entityType: 'result_winner', entityId: winnerId, requestId, afterData: { position } });
    return hydrateRevision(rev);
  },

  async removeDraftWinner(
    revisionId: string,
    winnerId: string,
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev || rev.status !== 'draft') throw new AppError(409, 'NOT_DRAFT', 'Only draft revision winners can be removed.');
    const idx = previewState.winners.findIndex((w) => w.id === winnerId && w.revisionId === revisionId);
    if (idx === -1) throw new AppError(404, 'NOT_FOUND', 'Winner entry not found.');
    previewState.winners.splice(idx, 1);
    rev.updatedAt = nowIso();
    await recordAudit({ actor, action: 'result.remove_winner', entityType: 'result_winner', entityId: winnerId, requestId });
    return hydrateRevision(rev);
  },

  validateRevisionForPublication(revisionId: string): { valid: boolean; issues: string[] } {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    const issues: string[] = [];
    const event = getEventMap().get(rev.eventId);
    if (!event || !event.isActive) issues.push('Event does not exist or is inactive.');
    if (rev.status !== 'draft') issues.push(`Revision status must be draft (currently ${rev.status}).`);
    const winners = previewState.winners.filter((w) => w.revisionId === revisionId);
    if (winners.length === 0) issues.push('At least one winner entry is required before publication.');

    const seenEntries = new Set<string>();
    const students = getStudentMap();
    const depts = getDeptMap();
    for (const w of winners) {
      if (seenEntries.has(w.entryId)) issues.push('Duplicate winner entry detected.');
      seenEntries.add(w.entryId);
      const entry = previewState.entries.find((e) => e.id === w.entryId);
      if (!entry || entry.eventId !== rev.eventId) {
        issues.push('One or more winner entries do not belong to this event.');
        continue;
      }
      if (event) {
        try {
          validateEntryMembership(event, entry.departmentId, entry.memberStudentIds, students, depts);
        } catch (err) {
          if (err instanceof AppError) issues.push(err.message);
        }
      }
    }
    return { valid: issues.length === 0, issues };
  },

  async publishRevision(revisionId: string, actor: AdminProfile, requestId: string): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    const check = this.validateRevisionForPublication(revisionId);
    if (!check.valid) {
      throw new AppError(422, 'PUBLICATION_INVALID', check.issues.join(' '));
    }

    const now = nowIso();
    // Supersede any existing published revision atomically
    const existingPublished = previewState.revisions.find(
      (r) => r.eventId === rev.eventId && r.status === 'published' && r.id !== rev.id,
    );
    if (existingPublished) {
      existingPublished.status = 'superseded';
      existingPublished.updatedAt = now;
      rev.supersedesRevisionId = existingPublished.id;
    }

    rev.status = 'published';
    rev.publishedBy = actor.userId;
    rev.publishedAt = now;
    rev.updatedAt = now;

    await recordAudit({
      actor,
      action: 'result.publish',
      entityType: 'result_revision',
      entityId: rev.id,
      requestId,
      beforeData: { status: 'draft' },
      afterData: { status: 'published', supersededRevisionId: existingPublished?.id ?? null },
    });
    await realtimeHub.emitPublic('result.published', rev.eventId);
    return hydrateRevision(rev);
  },

  async recallRevision(
    revisionId: string,
    input: { reasonCode: string; justification: string; confirmation: true },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Result revision not found.');
    if (rev.status !== 'published') {
      throw new AppError(409, 'NOT_PUBLISHED', 'Only an active published revision can be recalled.');
    }
    const now = nowIso();
    rev.status = 'recalled';
    rev.recalledBy = actor.userId;
    rev.recalledAt = now;
    rev.recallReasonCode = input.reasonCode;
    rev.recallJustification = input.justification;
    rev.updatedAt = now;

    await recordAudit({
      actor,
      action: 'result.recall',
      entityType: 'result_revision',
      entityId: rev.id,
      requestId,
      reason: input.justification,
      beforeData: { status: 'published' },
      afterData: { status: 'recalled', reasonCode: input.reasonCode },
    });
    await realtimeHub.emitPublic('result.recalled', rev.eventId);
    return hydrateRevision(rev);
  },

  async recallWinner(
    revisionId: string,
    winnerId: string,
    input: { reasonCode: string; justification: string; confirmation: true },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev || rev.status !== 'published') {
      throw new AppError(409, 'NOT_PUBLISHED', 'Winner recall is only valid on an active published revision.');
    }
    const winner = previewState.winners.find((w) => w.id === winnerId && w.revisionId === revisionId);
    if (!winner) throw new AppError(404, 'NOT_FOUND', 'Winner entry not found.');
    const existingRecall = previewState.winnerRecalls.find((r) => r.winnerId === winnerId && r.restoredAt === null);
    if (existingRecall) throw new AppError(409, 'ALREADY_RECALLED', 'This winner entry is already recalled.');

    previewState.winnerRecalls.push({
      id: uid(),
      winnerId,
      reasonCode: input.reasonCode,
      justification: input.justification,
      recalledBy: actor.userId,
      recalledAt: nowIso(),
      restoredAt: null,
      restoredBy: null,
    });

    await recordAudit({
      actor,
      action: 'result.winner_recall',
      entityType: 'result_winner',
      entityId: winnerId,
      requestId,
      reason: input.justification,
      afterData: { revisionId, reasonCode: input.reasonCode },
    });
    await realtimeHub.emitPublic('result.recalled', rev.eventId);
    return hydrateRevision(rev);
  },

  async restoreWinner(revisionId: string, winnerId: string, actor: AdminProfile, requestId: string): Promise<ResultRevision> {
    const rev = previewState.revisions.find((r) => r.id === revisionId);
    if (!rev || rev.status !== 'published') {
      throw new AppError(409, 'NOT_PUBLISHED', 'Can only restore a winner on a currently published revision.');
    }
    const recall = previewState.winnerRecalls.find((r) => r.winnerId === winnerId && r.restoredAt === null);
    if (!recall) throw new AppError(404, 'NOT_RECALLED', 'No active recall found for this winner.');
    recall.restoredAt = nowIso();
    recall.restoredBy = actor.userId;

    await recordAudit({
      actor,
      action: 'result.winner_restore',
      entityType: 'result_winner',
      entityId: winnerId,
      requestId,
      afterData: { revisionId },
    });
    await realtimeHub.emitPublic('result.published', rev.eventId);
    return hydrateRevision(rev);
  },

  async createCorrectedRevision(revisionId: string, actor: AdminProfile, requestId: string): Promise<ResultRevision> {
    const source = previewState.revisions.find((r) => r.id === revisionId);
    if (!source) throw new AppError(404, 'NOT_FOUND', 'Source revision not found.');
    const sourceWinners = previewState.winners
      .filter((w) => w.revisionId === revisionId)
      .map((w) => ({ position: w.position, entryId: w.entryId }));

    const draft = await this.createDraftRevision(
      source.eventId,
      {
        notes: `Correction draft based on revision #${source.revisionNumber}`,
        winners: sourceWinners,
      },
      actor,
      requestId,
    );
    const rawDraft = previewState.revisions.find((r) => r.id === draft.id)!;
    rawDraft.supersedesRevisionId = source.id;
    await recordAudit({
      actor,
      action: 'result.create_correction',
      entityType: 'result_revision',
      entityId: draft.id,
      requestId,
      afterData: { basedOnRevisionId: source.id, revisionNumber: draft.revisionNumber },
    });
    return hydrateRevision(rawDraft);
  },

  // ---- Penalties (append-only) ----
  listDepartmentPenalties(departmentId: string): DepartmentPenalty[] {
    const reversedIds = new Set(
      previewState.penalties
        .filter((p) => p.reversesPenaltyId)
        .map((p) => p.reversesPenaltyId!),
    );
    const deptName = getDeptMap().get(departmentId)?.name;
    return previewState.penalties
      .filter((p) => p.departmentId === departmentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({
        ...p,
        departmentName: deptName,
        isReversed: reversedIds.has(p.id),
      }));
  },

  getPenaltyById(penaltyId: string): DepartmentPenalty {
    const p = previewState.penalties.find((x) => x.id === penaltyId);
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Penalty record not found.');
    const isReversed = previewState.penalties.some((x) => x.reversesPenaltyId === p.id);
    return { ...p, departmentName: getDeptMap().get(p.departmentId)?.name, isReversed };
  },

  async createPenalty(
    departmentId: string,
    input: { points: number; remarks: string },
    actor: AdminProfile,
    requestId: string,
  ): Promise<DepartmentPenalty> {
    const dept = getDeptMap().get(departmentId);
    if (!dept) throw new AppError(404, 'NOT_FOUND', 'Department not found.');
    const penalty: DepartmentPenalty = {
      id: uid(),
      departmentId,
      departmentName: dept.name,
      points: Number(input.points),
      remarks: input.remarks.trim(),
      createdBy: actor.userId,
      createdAt: nowIso(),
      reversesPenaltyId: null,
      correctionReason: null,
    };
    previewState.penalties.unshift(penalty);
    await recordAudit({
      actor,
      action: 'penalty.create',
      entityType: 'department_penalty',
      entityId: penalty.id,
      requestId,
      reason: penalty.remarks,
      afterData: { departmentId, points: penalty.points },
    });
    await realtimeHub.emitPublic('penalty.updated', departmentId);
    return { ...penalty, isReversed: false };
  },

  async reversePenalty(
    penaltyId: string,
    correctionReason: string,
    actor: AdminProfile,
    requestId: string,
  ): Promise<DepartmentPenalty> {
    const original = previewState.penalties.find((p) => p.id === penaltyId);
    if (!original) throw new AppError(404, 'NOT_FOUND', 'Penalty record not found.');
    if (original.reversesPenaltyId) {
      throw new AppError(422, 'CANNOT_REVERSE_REVERSAL', 'A reversal record cannot itself be reversed.');
    }
    if (previewState.penalties.some((p) => p.reversesPenaltyId === penaltyId)) {
      throw new AppError(409, 'ALREADY_REVERSED', 'This penalty has already been reversed.');
    }

    const reversal: DepartmentPenalty = {
      id: uid(),
      departmentId: original.departmentId,
      departmentName: getDeptMap().get(original.departmentId)?.name,
      points: original.points,
      remarks: `Reversal of penalty ${original.id.slice(0, 8)}`,
      createdBy: actor.userId,
      createdAt: nowIso(),
      reversesPenaltyId: original.id,
      correctionReason: correctionReason.trim(),
    };
    previewState.penalties.unshift(reversal);
    await recordAudit({
      actor,
      action: 'penalty.reverse',
      entityType: 'department_penalty',
      entityId: reversal.id,
      requestId,
      reason: correctionReason.trim(),
      afterData: { reversesPenaltyId: original.id, departmentId: original.departmentId, points: original.points },
    });
    await realtimeHub.emitPublic('penalty.updated', original.departmentId);
    return { ...reversal, isReversed: false };
  },

  // ---- Leaderboards (derived strictly from active published winners + active penalties) ----
  async getDepartmentLeaderboard(): Promise<DepartmentLeaderboardRow[]> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase
        .from('department_leaderboard_view')
        .select('department_id, code, name, earned_points, penalty_points, final_points, rank');
      if (error) throw error;
      return (data || []).map((r) => ({
        rank: Number(r.rank),
        departmentId: r.department_id,
        code: r.code,
        departmentName: r.name,
        earnedPoints: Number(r.earned_points),
        penaltyPoints: Number(r.penalty_points),
        finalPoints: Number(r.final_points),
      }));
    }

    const activeWinners = getActiveWinnersPreview();
    const reversedPenaltyIds = new Set(
      previewState.penalties
        .filter((p) => p.reversesPenaltyId)
        .map((p) => p.reversesPenaltyId!),
    );

    const earnedByDept = new Map<string, number>();
    for (const aw of activeWinners) {
      const prev = earnedByDept.get(aw.entry.departmentId) || 0;
      earnedByDept.set(aw.entry.departmentId, prev + aw.departmentPoints);
    }

    const penaltyByDept = new Map<string, number>();
    for (const p of previewState.penalties) {
      if (p.reversesPenaltyId || reversedPenaltyIds.has(p.id)) continue;
      penaltyByDept.set(p.departmentId, (penaltyByDept.get(p.departmentId) || 0) + p.points);
    }

    const base = previewState.departments
      .filter((d) => d.isActive)
      .map((d) => {
        const earned = earnedByDept.get(d.id) || 0;
        const penalty = penaltyByDept.get(d.id) || 0;
        return {
          departmentId: d.id,
          code: d.code,
          departmentName: d.name,
          earnedPoints: Number(earned.toFixed(2)),
          penaltyPoints: Number(penalty.toFixed(2)),
          finalPoints: Number((earned - penalty).toFixed(2)),
        };
      });

    return applyCompetitionRanking(base, (r) => r.finalPoints, (r) => r.departmentName);
  },

  async getIndividualLeaderboard(
    filter: LeaderboardFilter = 'overall',
    opts?: { departmentId?: string; year?: StudentYear; limit?: number },
  ): Promise<IndividualLeaderboardRow[]> {
    if (isSupabaseConfigured()) return supabaseOps.getIndividualLeaderboard(filter, opts);
    const activeWinners = getActiveWinnersPreview();
    const depts = getDeptMap();
    const pointsByStudent = new Map<string, number>();

    for (const aw of activeWinners) {
      if (filter === 'sargapradipa' && aw.event.stageType !== 'offstage') continue;
      if (filter === 'kalapratibha' && aw.event.stageType !== 'onstage') continue;
      if (filter === 'kalathilakam' && aw.event.stageType !== 'onstage') continue;

      for (const member of aw.members) {
        if (!member.isActive) continue;
        if (filter === 'kalapratibha' && member.gender !== 'male') continue;
        if (filter === 'kalathilakam' && member.gender !== 'female') continue;
        pointsByStudent.set(member.id, (pointsByStudent.get(member.id) || 0) + aw.individualPoints);
      }
    }

    const rows = previewState.students
      .filter((s) => {
        if (!s.isActive) return false;
        if (filter === 'kalapratibha' && s.gender !== 'male') return false;
        if (filter === 'kalathilakam' && s.gender !== 'female') return false;
        if (opts?.departmentId && s.departmentId !== opts.departmentId) return false;
        if (opts?.year && s.year !== opts.year) return false;
        return (pointsByStudent.get(s.id) || 0) > 0;
      })
      .map((s) => ({
        studentId: s.id,
        fullName: s.fullName,
        departmentId: s.departmentId,
        departmentName: depts.get(s.departmentId)?.name || 'Unknown Department',
        year: s.year,
        gender: s.gender,
        points: pointsByStudent.get(s.id) || 0,
      }));

    const ranked = applyCompetitionRanking(rows, (r) => r.points, (r) => r.fullName);
    return opts?.limit ? ranked.slice(0, opts.limit) : ranked;
  },

  // ---- Schedule ----
  listSchedule(includePrivate = false): ScheduleItem[] {
    const events = getEventMap();
    return [...previewState.schedule]
      .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || (a.startTime || '').localeCompare(b.startTime || '') || a.displayOrder - b.displayOrder)
      .map((item) => {
        const ev = item.eventId ? events.get(item.eventId) : undefined;
        return {
          ...item,
          eventName: ev?.name ?? null,
          stageType: ev?.stageType ?? null,
          participationType: ev?.participationType ?? null,
          adminNote: includePrivate ? item.adminNote : undefined,
        };
      });
  },

  async createScheduleItem(
    input: {
      eventId?: string | null;
      title: string;
      eventDate: string;
      startTime?: string | null;
      endTime?: string | null;
      venue?: string | null;
      status: EventStatus;
      adminNote?: string | null;
      displayOrder: number;
    },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ScheduleItem> {
    if (input.startTime && input.endTime && input.endTime <= input.startTime) {
      throw new AppError(422, 'INVALID_TIME_RANGE', 'End time must be after start time.');
    }
    const now = nowIso();
    const item: ScheduleItem = {
      id: uid(),
      eventId: input.eventId || null,
      externalSourceId: null,
      title: input.title,
      eventDate: input.eventDate,
      startTime: input.startTime || null,
      endTime: input.endTime || null,
      venue: input.venue || null,
      status: input.status,
      adminNote: input.adminNote || null,
      displayOrder: input.displayOrder,
      createdAt: now,
      updatedAt: now,
    };
    previewState.schedule.push(item);
    await recordAudit({ actor, action: 'schedule.create', entityType: 'schedule_item', entityId: item.id, requestId, afterData: { title: item.title, status: item.status } });
    await realtimeHub.emitPublic('schedule.updated', item.id);
    return item;
  },

  async updateScheduleItem(
    id: string,
    input: Partial<{
      eventId: string | null;
      title: string;
      eventDate: string;
      startTime: string | null;
      endTime: string | null;
      venue: string | null;
      status: EventStatus;
      adminNote: string | null;
      displayOrder: number;
    }>,
    actor: AdminProfile,
    requestId: string,
  ): Promise<ScheduleItem> {
    const item = previewState.schedule.find((s) => s.id === id);
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Schedule item not found.');
    const nextStart = input.startTime !== undefined ? input.startTime : item.startTime;
    const nextEnd = input.endTime !== undefined ? input.endTime : item.endTime;
    if (nextStart && nextEnd && nextEnd <= nextStart) {
      throw new AppError(422, 'INVALID_TIME_RANGE', 'End time must be after start time.');
    }
    const before = { status: item.status, venue: item.venue, startTime: item.startTime };
    Object.assign(item, input, { updatedAt: nowIso() });
    await recordAudit({ actor, action: 'schedule.update', entityType: 'schedule_item', entityId: id, requestId, beforeData: before, afterData: { status: item.status, venue: item.venue } });
    await realtimeHub.emitPublic('schedule.updated', id);
    return { ...item };
  },

  async deleteScheduleItem(id: string, actor: AdminProfile, requestId: string): Promise<void> {
    const idx = previewState.schedule.findIndex((s) => s.id === id);
    if (idx === -1) throw new AppError(404, 'NOT_FOUND', 'Schedule item not found.');
    previewState.schedule.splice(idx, 1);
    await recordAudit({ actor, action: 'schedule.delete', entityType: 'schedule_item', entityId: id, requestId });
    await realtimeHub.emitPublic('schedule.updated', id);
  },

  validateScheduleImport(
    rows: Array<{ sourceId: string; eventCode?: string | null; title: string; eventDate: string; startTime?: string | null; endTime?: string | null; venue?: string | null; status?: EventStatus; displayOrder?: number }>,
  ) {
    const seen = new Set<string>();
    const existingBySource = new Map(
      previewState.schedule.filter((s) => s.externalSourceId).map((s) => [s.externalSourceId!, s]),
    );
    const report = rows.map((row, idx) => {
      if (seen.has(row.sourceId)) {
        return { row: idx + 1, sourceId: row.sourceId, title: row.title, action: 'invalid' as const, message: 'Duplicate sourceId in file.' };
      }
      seen.add(row.sourceId);
      if (row.startTime && row.endTime && row.endTime <= row.startTime) {
        return { row: idx + 1, sourceId: row.sourceId, title: row.title, action: 'invalid' as const, message: 'End time must be after start time.' };
      }
      const existing = existingBySource.get(row.sourceId);
      if (existing) {
        return { row: idx + 1, sourceId: row.sourceId, title: row.title, action: 'existing' as const, message: `Matches "${existing.title}".` };
      }
      return { row: idx + 1, sourceId: row.sourceId, title: row.title, action: 'insert' as const, message: 'Ready to insert.' };
    });
    return {
      totalRows: rows.length,
      toInsert: report.filter((r) => r.action === 'insert').length,
      existing: report.filter((r) => r.action === 'existing').length,
      invalid: report.filter((r) => r.action === 'invalid').length,
      rows: report,
    };
  },

  async importSchedule(
    rows: Array<{ sourceId: string; eventCode?: string | null; title: string; eventDate: string; startTime?: string | null; endTime?: string | null; venue?: string | null; status?: EventStatus; displayOrder?: number }>,
    updateExisting: boolean,
    actor: AdminProfile,
    requestId: string,
  ) {
    const check = this.validateScheduleImport(rows);
    if (check.invalid > 0) throw new AppError(422, 'IMPORT_VALIDATION_FAILED', 'Fix invalid schedule rows before importing.');
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const now = nowIso();
    const eventsByCode = new Map(previewState.events.filter((e) => e.code).map((e) => [e.code!, e]));

    for (const row of rows) {
      const existing = previewState.schedule.find((s) => s.externalSourceId === row.sourceId);
      const matchedEvent = row.eventCode ? eventsByCode.get(row.eventCode) : undefined;
      if (existing) {
        if (updateExisting) {
          existing.title = row.title;
          existing.eventDate = row.eventDate;
          existing.startTime = row.startTime ?? existing.startTime;
          existing.endTime = row.endTime ?? existing.endTime;
          existing.venue = row.venue ?? existing.venue;
          if (row.status) existing.status = row.status;
          if (matchedEvent) existing.eventId = matchedEvent.id;
          existing.updatedAt = now;
          updated += 1;
        } else {
          skipped += 1;
        }
      } else {
        previewState.schedule.push({
          id: uid(),
          eventId: matchedEvent?.id ?? null,
          externalSourceId: row.sourceId,
          title: row.title,
          eventDate: row.eventDate,
          startTime: row.startTime || null,
          endTime: row.endTime || null,
          venue: row.venue || null,
          status: row.status || 'scheduled',
          adminNote: null,
          displayOrder: row.displayOrder ?? 0,
          createdAt: now,
          updatedAt: now,
        });
        inserted += 1;
      }
    }

    await recordAudit({ actor, action: 'schedule.import', entityType: 'import_job', entityId: null, requestId, afterData: { inserted, updated, skipped } });
    await realtimeHub.emitPublic('schedule.updated', null);
    return { totalRows: rows.length, insertedRows: inserted, updatedRows: updated, skippedRows: skipped };
  },

  // ---- Announcements ----
  listAnnouncements(publicOnly = false): Announcement[] {
    const events = getEventMap();
    const nowMs = Date.now();
    return previewState.announcements
      .filter((a) => {
        if (!publicOnly) return true;
        if (a.status !== 'published') return false;
        if (a.expiresAt && new Date(a.expiresAt).getTime() <= nowMs) return false;
        return true;
      })
      .sort((a, b) => b.priority - a.priority || (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt))
      .map((a) => ({
        ...a,
        relatedEventName: a.relatedEventId ? events.get(a.relatedEventId)?.name ?? null : null,
      }));
  },

  async createAnnouncement(
    input: { title: string; body: string; type: Announcement['type']; relatedEventId?: string | null; priority: number; expiresAt?: string | null },
    actor: AdminProfile,
    requestId: string,
  ): Promise<Announcement> {
    const now = nowIso();
    const a: Announcement = {
      id: uid(),
      title: input.title,
      body: input.body,
      type: input.type,
      relatedEventId: input.relatedEventId || null,
      priority: input.priority,
      status: 'draft',
      publishedAt: null,
      expiresAt: input.expiresAt || null,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    previewState.announcements.unshift(a);
    await recordAudit({ actor, action: 'announcement.create', entityType: 'announcement', entityId: a.id, requestId, afterData: { title: a.title, type: a.type } });
    return a;
  },

  async updateAnnouncement(
    id: string,
    input: Partial<{ title: string; body: string; type: Announcement['type']; relatedEventId: string | null; priority: number; expiresAt: string | null }>,
    actor: AdminProfile,
    requestId: string,
  ): Promise<Announcement> {
    const a = previewState.announcements.find((x) => x.id === id);
    if (!a) throw new AppError(404, 'NOT_FOUND', 'Announcement not found.');
    Object.assign(a, input, { updatedAt: nowIso() });
    await recordAudit({ actor, action: 'announcement.update', entityType: 'announcement', entityId: id, requestId });
    if (a.status === 'published') await realtimeHub.emitPublic('announcement.updated', id);
    return { ...a };
  },

  async setAnnouncementStatus(id: string, status: 'published' | 'archived', actor: AdminProfile, requestId: string): Promise<Announcement> {
    const a = previewState.announcements.find((x) => x.id === id);
    if (!a) throw new AppError(404, 'NOT_FOUND', 'Announcement not found.');
    const now = nowIso();
    a.status = status;
    if (status === 'published' && !a.publishedAt) a.publishedAt = now;
    a.updatedAt = now;
    await recordAudit({ actor, action: `announcement.${status}`, entityType: 'announcement', entityId: id, requestId });
    await realtimeHub.emitPublic('announcement.updated', id);
    return { ...a };
  },

  // ---- Result Templates & Poster Data ----
  async getActiveTemplate(): Promise<ResultTemplate | null> {
    if (isSupabaseConfigured()) {
      const tpl = await supabaseOps.getActiveTemplate();
      if (tpl) return tpl;
    }
    return previewState.templates.find((t) => t.isActive) || previewState.templates[0] || null;
  },

  async listTemplates(): Promise<ResultTemplate[]> {
    if (isSupabaseConfigured()) return supabaseOps.listTemplates();
    return [...previewState.templates];
  },

  async getActiveTemplateImage(): Promise<{ buffer: Buffer; mimeType: string }> {
    const active = await this.getActiveTemplate();
    if (isSupabaseConfigured() && active) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase.storage
        .from(active.storageBucket)
        .download(active.storagePath);
      if (!error && data) {
        return {
          buffer: Buffer.from(await data.arrayBuffer()),
          mimeType: active.mimeType || 'image/png',
        };
      }
    }
    try {
      const buf = await fs.readFile(LOCAL_RESULT_TEMPLATE_PATH);
      return { buffer: buf, mimeType: 'image/png' };
    } catch {
      throw new AppError(404, 'TEMPLATE_ASSET_MISSING', 'Active result template image is unavailable.');
    }
  },

  async createSignedTemplateUploadUrl(fileName: string, contentType: 'image/png' | 'image/jpeg' | 'image/webp') {
    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    const storagePath = `templates/${Date.now()}_${safeName}`;
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data, error } = await supabase.storage
        .from('result-templates')
        .createSignedUploadUrl(storagePath);
      if (error || !data) throw new AppError(500, 'UPLOAD_URL_FAILED', 'Unable to generate signed upload URL.');
      return { uploadUrl: data.signedUrl, token: data.token, storagePath, contentType };
    }
    return {
      uploadUrl: null,
      storagePath,
      contentType,
      assetUrl: DEFAULT_POSTER_TEMPLATE_URL,
      message: 'Supabase Storage is not connected yet; template registration will use the built-in archival template asset.',
    };
  },

  async registerTemplate(
    input: { name: string; storagePath: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; imageWidth: number; imageHeight: number; layoutConfig: PosterLayoutConfig; activate?: boolean },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultTemplate> {
    let assetUrl = DEFAULT_POSTER_TEMPLATE_URL;
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      assetUrl = supabase.storage.from('result-templates').getPublicUrl(input.storagePath).data.publicUrl;
    }

    const now = nowIso();
    if (input.activate) {
      for (const t of previewState.templates) t.isActive = false;
    }
    const tpl: ResultTemplate = {
      id: uid(),
      name: input.name,
      storageBucket: 'result-templates',
      storagePath: input.storagePath,
      assetUrl,
      mimeType: input.mimeType,
      imageWidth: input.imageWidth,
      imageHeight: input.imageHeight,
      layoutConfig: input.layoutConfig,
      isActive: Boolean(input.activate),
      createdAt: now,
      updatedAt: now,
    };
    previewState.templates.push(tpl);
    await recordAudit({ actor, action: 'template.create', entityType: 'result_template', entityId: tpl.id, requestId, afterData: { name: tpl.name, isActive: tpl.isActive } });
    if (tpl.isActive) await realtimeHub.emitPublic('template.updated', tpl.id);
    return tpl;
  },

  async updateTemplate(
    id: string,
    input: { name?: string; layoutConfig?: PosterLayoutConfig },
    actor: AdminProfile,
    requestId: string,
  ): Promise<ResultTemplate> {
    const tpl = previewState.templates.find((t) => t.id === id);
    if (!tpl) throw new AppError(404, 'NOT_FOUND', 'Template not found.');
    if (input.name !== undefined) tpl.name = input.name;
    if (input.layoutConfig !== undefined) tpl.layoutConfig = input.layoutConfig;
    tpl.updatedAt = nowIso();
    await recordAudit({ actor, action: 'template.update', entityType: 'result_template', entityId: id, requestId });
    if (tpl.isActive) await realtimeHub.emitPublic('template.updated', id);
    return { ...tpl };
  },

  async activateTemplate(id: string, actor: AdminProfile, requestId: string): Promise<ResultTemplate> {
    const tpl = previewState.templates.find((t) => t.id === id);
    if (!tpl) throw new AppError(404, 'NOT_FOUND', 'Template not found.');
    for (const t of previewState.templates) t.isActive = t.id === id;
    tpl.updatedAt = nowIso();
    await recordAudit({ actor, action: 'template.activate', entityType: 'result_template', entityId: id, requestId });
    await realtimeHub.emitPublic('template.updated', id);
    return { ...tpl };
  },

  async getPosterDataByRevision(revisionId: string): Promise<PublicPosterData> {
    if (isSupabaseConfigured()) return supabaseOps.getPosterDataByRevision(revisionId);
    const rev = previewState.revisions.find((r) => r.id === revisionId && r.status === 'published');
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'Published result revision not found.');
    const hydrated = hydrateRevision(rev);
    const event = getEventMap().get(rev.eventId)!;
    // Exclude actively recalled winners from public poster data
    const activeWinners = hydrated.winners.filter((w) => !w.recall || w.recall.restoredAt !== null);

    return {
      revisionId: rev.id,
      eventId: event.id,
      eventName: event.name,
      participationType: event.participationType,
      stageType: event.stageType,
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
      placements: buildPosterPlacements(event.participationType, activeWinners),
    };
  },

  async getPublishedResultByEvent(eventId: string): Promise<PublicPosterData> {
    if (isSupabaseConfigured()) {
      const detail = await supabaseOps.getPublicEventDetail(eventId);
      if (!detail.publishedResult) {
        throw new AppError(404, 'NOT_FOUND', 'No active published result for this event.');
      }
      return detail.publishedResult;
    }
    const rev = previewState.revisions.find((r) => r.eventId === eventId && r.status === 'published');
    if (!rev) throw new AppError(404, 'NOT_FOUND', 'No active published result for this event.');
    return this.getPosterDataByRevision(rev.id);
  },

  async renderRevisionPosterPng(revisionId: string): Promise<{ buffer: Buffer; fileName: string }> {
    const posterData = await this.getPosterDataByRevision(revisionId);
    const activeTpl = await this.getActiveTemplate();
    let tplBuffer: Buffer | null = null;
    if (isSupabaseConfigured() && activeTpl) {
      const img = await this.getActiveTemplateImage();
      tplBuffer = img.buffer;
    }
    const buffer = await renderPosterPng(posterData, activeTpl, tplBuffer);
    const slug = posterData.eventName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'result';
    return { buffer, fileName: `${slug}-result.png` };
  },

  async renderEventPosterPng(eventId: string): Promise<{ buffer: Buffer; fileName: string }> {
    const posterData = await this.getPublishedResultByEvent(eventId);
    const activeTpl = await this.getActiveTemplate();
    let tplBuffer: Buffer | null = null;
    if (isSupabaseConfigured() && activeTpl) {
      const img = await this.getActiveTemplateImage();
      tplBuffer = img.buffer;
    }
    const buffer = await renderPosterPng(posterData, activeTpl, tplBuffer);
    const slug = posterData.eventName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'result';
    return { buffer, fileName: `${slug}-result.png` };
  },

  async deleteTemplate(id: string, actor: AdminProfile, requestId: string): Promise<void> {
    if (isSupabaseConfigured()) {
      const supabase = getSupabaseAdmin()!;
      const { data: tpl } = await supabase.from('result_templates').select('id, is_active').eq('id', id).maybeSingle();
      if (!tpl) throw new AppError(404, 'NOT_FOUND', 'Template not found.');
      if (tpl.is_active) throw new AppError(409, 'TEMPLATE_ACTIVE', 'Activate another template before deleting the active template.');
      await supabase.from('result_templates').delete().eq('id', id);
      await recordAudit({ actor, action: 'template.delete', entityType: 'result_template', entityId: id, requestId });
      return;
    }
    const idx = previewState.templates.findIndex((t) => t.id === id);
    if (idx === -1) throw new AppError(404, 'NOT_FOUND', 'Template not found.');
    if (previewState.templates[idx].isActive) {
      throw new AppError(409, 'TEMPLATE_ACTIVE', 'Activate another template before deleting the active template.');
    }
    previewState.templates.splice(idx, 1);
    await recordAudit({ actor, action: 'template.delete', entityType: 'result_template', entityId: id, requestId });
  },

  async listImportJobs(limit = 50) {
    if (isSupabaseConfigured()) return supabaseOps.listImportJobs(limit);
    return previewState.importJobs.slice(0, Math.min(limit, 100));
  },

  // ---- Audit Logs ----
  async listAuditLogs(opts: { actorUserId?: string; entityType?: string; limit?: number }): Promise<AuditLogEntry[]> {
    if (isSupabaseConfigured()) return supabaseOps.listAuditLogs(opts);
    return previewState.auditLogs
      .filter((log) => {
        if (opts.actorUserId && log.actorUserId !== opts.actorUserId) return false;
        if (opts.entityType && log.entityType !== opts.entityType) return false;
        return true;
      })
      .slice(0, Math.min(opts.limit || 50, 100));
  },
};
