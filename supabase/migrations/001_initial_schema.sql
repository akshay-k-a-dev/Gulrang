-- MAMO College Fine Arts Festival Management System
-- Migration 001: Complete PostgreSQL schema, constraints, views, RLS, storage & realtime
-- Source of truth: backend.md

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 6.1 Enums
-- ---------------------------------------------------------------------------

do $$ begin
  create type student_year as enum ('year_1', 'year_2', 'year_3', 'pg_1', 'pg_2');
exception when duplicate_object then null; end $$;

do $$ begin
  create type student_gender as enum ('male', 'female', 'other', 'unspecified');
exception when duplicate_object then null; end $$;

do $$ begin
  create type event_participation_type as enum ('individual', 'group');
exception when duplicate_object then null; end $$;

do $$ begin
  create type event_stage_type as enum ('onstage', 'offstage');
exception when duplicate_object then null; end $$;

do $$ begin
  create type event_status as enum ('scheduled', 'ongoing', 'delayed', 'completed', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type result_revision_status as enum ('draft', 'published', 'recalled', 'superseded');
exception when duplicate_object then null; end $$;

do $$ begin
  create type announcement_type as enum ('general', 'delay', 'rescheduled', 'results', 'important', 'notice');
exception when duplicate_object then null; end $$;

do $$ begin
  create type announcement_status as enum ('draft', 'published', 'archived');
exception when duplicate_object then null; end $$;

do $$ begin
  create type admin_role as enum ('super_admin', 'admin', 'results_manager', 'schedule_manager');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Updated-at trigger helper
-- ---------------------------------------------------------------------------

create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6.2 departments
-- ---------------------------------------------------------------------------

create table if not exists departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  display_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger departments_updated_at
  before update on departments
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.3 students (intentionally NO photo columns or photo storage references)
-- ---------------------------------------------------------------------------

create table if not exists students (
  id uuid primary key default gen_random_uuid(),
  student_code text unique,
  full_name text not null check (length(trim(full_name)) > 0),
  department_id uuid not null references departments(id) on delete restrict,
  year student_year not null,
  gender student_gender not null default 'unspecified',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists students_name_idx on students (lower(full_name));
create index if not exists students_department_idx on students (department_id);
create index if not exists students_active_idx on students (is_active);
create index if not exists students_dedupe_hint_idx
  on students (lower(full_name), department_id, year);

create trigger students_updated_at
  before update on students
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.4 events
-- ---------------------------------------------------------------------------

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null check (length(trim(name)) > 0),
  participation_type event_participation_type not null,
  stage_type event_stage_type not null,
  description text,
  is_active boolean not null default true,
  source_type text not null default 'manual'
    check (source_type in ('manual', 'json_import')),
  external_source_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists events_type_idx on events (participation_type, stage_type);
create unique index if not exists events_external_source_idx
  on events (source_type, external_source_id)
  where external_source_id is not null;

create trigger events_updated_at
  before update on events
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.5 event_entries
-- ---------------------------------------------------------------------------

create table if not exists event_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete restrict,
  entry_label text,
  department_id uuid not null references departments(id) on delete restrict,
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (id, event_id)
);

create index if not exists event_entries_event_idx on event_entries (event_id);
create index if not exists event_entries_department_idx on event_entries (department_id);

-- ---------------------------------------------------------------------------
-- 6.6 event_entry_members
-- ---------------------------------------------------------------------------

create table if not exists event_entry_members (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references event_entries(id) on delete restrict,
  student_id uuid not null references students(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (entry_id, student_id)
);

create index if not exists event_entry_members_student_idx
  on event_entry_members (student_id);

-- ---------------------------------------------------------------------------
-- 6.7 result_revisions
-- ---------------------------------------------------------------------------

create table if not exists result_revisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete restrict,
  revision_number integer not null,
  status result_revision_status not null default 'draft',
  notes text,
  created_by uuid not null,
  published_by uuid,
  published_at timestamptz,
  recalled_by uuid,
  recalled_at timestamptz,
  recall_reason_code text,
  recall_justification text,
  supersedes_revision_id uuid references result_revisions(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, revision_number)
);

-- Only one active published revision per event
create unique index if not exists one_current_published_revision_per_event
  on result_revisions (event_id)
  where status = 'published';

create trigger result_revisions_updated_at
  before update on result_revisions
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.8 result_winners (NO unique constraint on (revision_id, position))
-- ---------------------------------------------------------------------------

create table if not exists result_winners (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references result_revisions(id) on delete restrict,
  entry_id uuid not null references event_entries(id) on delete restrict,
  position smallint not null check (position in (1, 2, 3)),
  created_at timestamptz not null default now(),
  unique (revision_id, entry_id)
);

create index if not exists result_winners_revision_position_idx
  on result_winners (revision_id, position);

-- ---------------------------------------------------------------------------
-- 6.9 result_winner_recalls
-- ---------------------------------------------------------------------------

create table if not exists result_winner_recalls (
  id uuid primary key default gen_random_uuid(),
  winner_id uuid not null references result_winners(id) on delete restrict,
  reason_code text not null,
  justification text not null check (length(trim(justification)) > 0),
  recalled_by uuid not null,
  recalled_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid
);

-- At most one active (unrestored) recall per winner
create unique index if not exists one_active_recall_per_winner
  on result_winner_recalls (winner_id)
  where restored_at is null;

-- ---------------------------------------------------------------------------
-- 6.10 department_penalties (append-only ledger)
-- ---------------------------------------------------------------------------

create table if not exists department_penalties (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references departments(id) on delete restrict,
  points numeric(8,2) not null check (points > 0),
  remarks text not null check (length(trim(remarks)) > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  reverses_penalty_id uuid references department_penalties(id) on delete restrict,
  correction_reason text,
  check (reverses_penalty_id is null or (correction_reason is not null and length(trim(correction_reason)) > 0))
);

create index if not exists department_penalties_department_idx
  on department_penalties (department_id, created_at desc);

-- Enforce at most one reversal per original penalty
create unique index if not exists one_reversal_per_penalty
  on department_penalties (reverses_penalty_id)
  where reverses_penalty_id is not null;

-- ---------------------------------------------------------------------------
-- 6.11 schedule_items
-- ---------------------------------------------------------------------------

create table if not exists schedule_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id) on delete set null,
  external_source_id text unique,
  title text not null check (length(trim(title)) > 0),
  event_date date not null,
  start_time time,
  end_time time,
  venue text,
  status event_status not null default 'scheduled',
  admin_note text,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  check (end_time is null or start_time is null or end_time > start_time)
);

create index if not exists schedule_date_idx on schedule_items (event_date, start_time);
create index if not exists schedule_status_idx on schedule_items (status);

create trigger schedule_items_updated_at
  before update on schedule_items
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.12 announcements
-- ---------------------------------------------------------------------------

create table if not exists announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  body text not null check (length(trim(body)) > 0),
  type announcement_type not null default 'general',
  related_event_id uuid references events(id) on delete set null,
  priority smallint not null default 0,
  status announcement_status not null default 'draft',
  published_at timestamptz,
  expires_at timestamptz,
  created_by uuid not null,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (expires_at is null or published_at is null or expires_at > published_at)
);

create index if not exists announcements_public_idx
  on announcements (status, published_at desc);

create trigger announcements_updated_at
  before update on announcements
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.13 result_templates
-- ---------------------------------------------------------------------------

create table if not exists result_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  storage_bucket text not null default 'result-templates',
  storage_path text not null,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  image_width integer,
  image_height integer,
  layout_config jsonb not null,
  is_active boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists one_active_result_template
  on result_templates (is_active)
  where is_active = true;

create trigger result_templates_updated_at
  before update on result_templates
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.14 admin_profiles
-- ---------------------------------------------------------------------------

create table if not exists admin_profiles (
  user_id uuid primary key,
  display_name text not null check (length(trim(display_name)) > 0),
  role admin_role not null default 'admin',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger admin_profiles_updated_at
  before update on admin_profiles
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------
-- 6.15 audit_logs (append-only)
-- ---------------------------------------------------------------------------

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  request_id text,
  reason text,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_entity_idx
  on audit_logs (entity_type, entity_id, created_at desc);
create index if not exists audit_actor_idx
  on audit_logs (actor_user_id, created_at desc);

create or replace function prevent_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'Table % is append-only and cannot be modified or deleted', tg_table_name;
end;
$$;

drop trigger if exists audit_logs_immutable on audit_logs;
create trigger audit_logs_immutable
  before update or delete on audit_logs
  for each row execute function prevent_mutation();

drop trigger if exists department_penalties_immutable on department_penalties;
create trigger department_penalties_immutable
  before update or delete on department_penalties
  for each row execute function prevent_mutation();

-- ---------------------------------------------------------------------------
-- 6.16 import_jobs & idempotency_keys & public_realtime_events
-- ---------------------------------------------------------------------------

create table if not exists import_jobs (
  id uuid primary key default gen_random_uuid(),
  import_type text not null check (import_type in ('events', 'schedule')),
  file_name text not null,
  status text not null check (status in ('validated', 'completed', 'failed')),
  total_rows integer not null default 0,
  inserted_rows integer not null default 0,
  updated_rows integer not null default 0,
  skipped_rows integer not null default 0,
  error_report jsonb,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists idempotency_keys (
  key text primary key,
  method text not null,
  path text not null,
  actor_user_id uuid,
  status_code integer not null,
  response_body jsonb not null,
  created_at timestamptz not null default now()
);

-- Public-safe realtime outbox (never contains admin justifications or private fields)
create table if not exists public_realtime_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  entity_id uuid,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 16. Derived Scoring Views (single SQL source of truth)
-- ---------------------------------------------------------------------------

create or replace view active_published_winners as
select
  rw.id as winner_id,
  rw.revision_id,
  rr.event_id,
  e.name as event_name,
  e.participation_type,
  e.stage_type,
  rw.entry_id,
  ee.entry_label,
  ee.department_id,
  rw.position,
  case rw.position
    when 1 then 5
    when 2 then 3
    when 3 then 1
  end as individual_points,
  case e.participation_type
    when 'individual' then
      case rw.position
        when 1 then 5
        when 2 then 3
        when 3 then 1
      end
    when 'group' then
      case rw.position
        when 1 then 10
        when 2 then 6
        when 3 then 2
      end
  end as department_points,
  rr.published_at
from result_winners rw
join result_revisions rr on rr.id = rw.revision_id
join events e on e.id = rr.event_id
join event_entries ee on ee.id = rw.entry_id
where rr.status = 'published'
  and not exists (
    select 1
    from result_winner_recalls rwr
    where rwr.winner_id = rw.id
      and rwr.restored_at is null
  );

create or replace view department_leaderboard_view as
with earned as (
  select
    department_id,
    coalesce(sum(department_points), 0)::numeric(10,2) as earned_points
  from active_published_winners
  group by department_id
),
active_penalties as (
  select
    dp.department_id,
    coalesce(sum(dp.points), 0)::numeric(10,2) as penalty_points
  from department_penalties dp
  where dp.reverses_penalty_id is null
    and not exists (
      select 1
      from department_penalties rev
      where rev.reverses_penalty_id = dp.id
    )
  group by dp.department_id
)
select
  d.id as department_id,
  d.code,
  d.name,
  coalesce(e.earned_points, 0)::numeric(10,2) as earned_points,
  coalesce(p.penalty_points, 0)::numeric(10,2) as penalty_points,
  (coalesce(e.earned_points, 0) - coalesce(p.penalty_points, 0))::numeric(10,2) as final_points,
  rank() over (
    order by (coalesce(e.earned_points, 0) - coalesce(p.penalty_points, 0)) desc
  ) as rank
from departments d
left join earned e on e.department_id = d.id
left join active_penalties p on p.department_id = d.id
where d.is_active = true
order by final_points desc, d.name asc;

create or replace view individual_points_by_student_view as
select
  s.id as student_id,
  s.full_name,
  s.department_id,
  d.name as department_name,
  s.year,
  s.gender,
  coalesce(sum(apw.individual_points), 0)::integer as overall_points,
  coalesce(sum(apw.individual_points) filter (where apw.stage_type = 'offstage'), 0)::integer as sargapradipa_points,
  coalesce(sum(apw.individual_points) filter (where apw.stage_type = 'onstage' and s.gender = 'male'), 0)::integer as kalapratibha_points,
  coalesce(sum(apw.individual_points) filter (where apw.stage_type = 'onstage' and s.gender = 'female'), 0)::integer as kalathilakam_points
from students s
join departments d on d.id = s.department_id
left join event_entry_members eem on eem.student_id = s.id
left join active_published_winners apw on apw.entry_id = eem.entry_id
where s.is_active = true
group by s.id, d.name;

-- ---------------------------------------------------------------------------
-- 2.3 Row Level Security (public reads ONLY safe rows; ALL writes via API service role)
-- ---------------------------------------------------------------------------

alter table departments enable row level security;
alter table students enable row level security;
alter table events enable row level security;
alter table event_entries enable row level security;
alter table event_entry_members enable row level security;
alter table result_revisions enable row level security;
alter table result_winners enable row level security;
alter table result_winner_recalls enable row level security;
alter table department_penalties enable row level security;
alter table schedule_items enable row level security;
alter table announcements enable row level security;
alter table result_templates enable row level security;
alter table admin_profiles enable row level security;
alter table audit_logs enable row level security;
alter table import_jobs enable row level security;
alter table idempotency_keys enable row level security;
alter table public_realtime_events enable row level security;

-- Public-safe read policies for Realtime and non-sensitive reads
create policy "public_read_active_departments" on departments
  for select using (is_active = true);

create policy "public_read_schedule_items" on schedule_items
  for select using (true);

create policy "public_read_published_announcements" on announcements
  for select using (
    status = 'published'
    and (expires_at is null or expires_at > now())
  );

create policy "public_read_realtime_outbox" on public_realtime_events
  for select using (true);

create policy "public_read_active_result_templates" on result_templates
  for select using (is_active = true);

-- Explicitly deny direct anon/authenticated writes on all tables (service_role bypasses RLS)
-- Note: students, audit_logs, department_penalties, result_winner_recalls, admin_profiles,
-- import_jobs, idempotency_keys remain completely closed to direct public Supabase client access.

-- ---------------------------------------------------------------------------
-- Realtime publication (only public-safe tables)
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table schedule_items;
alter publication supabase_realtime add table announcements;
alter publication supabase_realtime add table public_realtime_events;

-- ---------------------------------------------------------------------------
-- Storage bucket for official result templates ONLY (no student photo buckets)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'result-templates',
  'result-templates',
  true,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;
