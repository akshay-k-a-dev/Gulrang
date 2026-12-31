# Backend & Database Specification

## MAMO College Fine Arts Festival Management System

**Document:** `backend.md`\
**Status:** Implementation specification\
**Scope:** Backend architecture, PostgreSQL schema, API contracts,
business rules, security, imports, realtime events, auditability, and
deployment.

------------------------------------------------------------------------

## 1. Purpose and scope

This document defines the backend and database design for the Fine Arts
Festival Management System. It is intended to be the implementation
contract for the API and database.

The system must allow authorized administrators to manage students,
departments, events, group and individual results, scoring, penalties,
schedules, announcements, and result poster templates. Public visitors
must be able to browse published results, leaderboards, schedules,
announcements, and student achievement profiles, and download supported
exports and generated result posters.

### 1.1 Core principles

1.  PostgreSQL is the source of truth.
2.  Results are structured records, not image-only records.
3.  Only published results affect public pages and scoring.
4.  Published result history is never silently overwritten or
    permanently deleted.
5.  Recall, correction, and republication are explicit, audited
    operations.
6.  Leaderboards are derived from published results and penalty records,
    not manually edited totals.
7.  Group results support multiple winning groups at the same position.
8.  A student has one reusable profile and can participate in many
    events.
9.  Student photographs are out of scope. Do not create student photo
    fields, uploads, or storage buckets.
10. The official result poster template is an image asset. Generated
    posters are created on demand and are not stored by default.
11. Schedule and announcement changes must be visible without
    redeploying the application.
12. Administrative writes must be validated and authorized by the API,
    regardless of frontend checks.

### 1.2 Explicitly out of scope for the initial release

-   Student photograph uploads or galleries.
-   Public account registration.
-   Public result submissions.
-   Browser push notifications (may be considered later; realtime page
    updates are in scope).
-   Redis or a separate caching service.
-   Microservices.
-   Permanent storage of every generated result poster.
-   Automated event status transitions based only on clock time.

------------------------------------------------------------------------

## 2. Recommended architecture

### 2.1 Stack

  -----------------------------------------------------------------------
  Layer                   Recommended technology  Responsibility
  ----------------------- ----------------------- -----------------------
  Web client              React, TypeScript, Vite Public website and
                                                  admin dashboard

  API                     Fastify, TypeScript     Business rules,
                                                  validation,
                                                  authorization

  Validation              Zod                     Request and response
                                                  validation

  Database                Supabase PostgreSQL     Persistent relational
                                                  data

  Authentication          Supabase Auth           Admin identity and
                                                  sessions

  Realtime                Supabase Realtime       Public schedule,
                                                  announcement and
                                                  publication updates

  Object storage          Supabase Storage        Official result
                                                  template images only

  Deployment              Vercel                  Web app and serverless
                                                  API deployment

  Exports                 API-generated CSV       Structured data
                                                  downloads

  Poster rendering        Browser Canvas API      On-demand PNG
                                                  generation in the
                                                  frontend
  -----------------------------------------------------------------------

Use a Vercel-compatible Fastify deployment adapter. Do not assume a
permanently running Node process or in-memory session store. The API
must be stateless between requests.

### 2.2 Logical architecture

``` text
Browser
  ├── Public React application
  ├── Admin React application
  ├── Canvas poster renderer
  └── Supabase Realtime subscription
          |
          v
Fastify API (Vercel serverless)
  ├── Authentication and authorization
  ├── Request validation (Zod)
  ├── Student and event services
  ├── Result and scoring services
  ├── Schedule and announcement services
  ├── Import/export services
  └── Audit service
          |
          v
Supabase
  ├── PostgreSQL
  ├── Supabase Auth
  ├── Realtime publication
  └── Storage (result template assets)
```

### 2.3 Security boundaries

-   The browser must never receive the Supabase service-role key.
-   The API verifies the Supabase access token for protected requests.
-   All admin mutations are performed through the API.
-   The API checks admin status and permission on every protected
    request.
-   Supabase Row Level Security (RLS) must be enabled on tables exposed
    through Supabase APIs.
-   Public clients should not be given direct write access to
    application tables.
-   Realtime should expose only the public-safe tables or public-safe
    change events.
-   Do not expose private admin remarks, audit details, email addresses,
    or internal metadata through public queries or Realtime.
-   Store secrets only in deployment environment variables.

------------------------------------------------------------------------

## 3. Domain model and terminology

### 3.1 Main concepts

-   **Department:** Academic department participating in the festival.
-   **Student:** A persistent student profile with a department, year,
    and gender.
-   **Event:** A competition item. It is individual or group, and
    onstage or offstage.
-   **Event entry:** One contestant entry in an event. An individual
    entry has one student; a group entry has one or more students.
-   **Result revision:** A version of the result for an event. A result
    revision contains one or more winning placements.
-   **Winner entry:** One winning contestant/group at a particular
    position. Multiple winner entries may share the same position.
-   **Result publication:** A published revision that is currently
    active for public display and scoring.
-   **Recall:** Withdrawal of a published revision or a specific winner
    entry, with mandatory justification.
-   **Penalty:** A department point deduction with mandatory
    justification.
-   **Schedule item:** An event's operational date/time/venue/status.
-   **Announcement:** A public notice, optionally related to an event.
-   **Result template:** An uploaded official background image plus
    saved text-layout configuration.

### 3.2 Event classifications

Each event has:

-   `participation_type`: `individual` or `group`
-   `stage_type`: `onstage` or `offstage`

These two classifications must be independent. They determine scoring
and category leaderboards.

### 3.3 Student year values

Use a controlled enum:

-   `year_1`
-   `year_2`
-   `year_3`
-   `pg_1`
-   `pg_2`

Gender values:

-   `male`
-   `female`
-   `other`
-   `unspecified`

The last two values are retained for inclusive and accurate student
records. The male/female award leaderboard filters must include only the
corresponding explicit gender values.

------------------------------------------------------------------------

## 4. Scoring rules

Scoring must be implemented centrally in one backend service or
configuration module. Do not duplicate scoring constants across route
handlers or frontend code.

### 4.1 Individual event scoring

  Position     Student points   Department points
  ---------- ---------------- -------------------
  1st                       5                   5
  2nd                       3                   3
  3rd                       1                   1

For an individual event, one winning entry normally contains one
student.

### 4.2 Group event scoring

  -----------------------------------------------------------------------
  Position                Points for each group     Department points per
                                         member             winning group
  ------------------- ------------------------- -------------------------
  1st                                         5                        10

  2nd                                         3                         6

  3rd                                         1                         2
  -----------------------------------------------------------------------

Example: a five-member group wins first place.

-   Each of the five students receives 5 individual points.
-   25 individual points are distributed across the five students.
-   The department receives one 10-point group award, not 10 points per
    member.

### 4.3 Multiple winners at the same position

The result model must allow any number of winner entries at each
supported position.

Example:

``` text
Group Dance
  First place:
    - Group A: Arun, Rahul
    - Group B: Adithya, Nikhil

  Second place:
    - Group C: Meera, Anjali
    - Group D: Vivek, Akhil

  Third place:
    - Group E: ...
```

Each winning group receives the award for its position. Every member
receives the individual points for that position. The department award
is calculated once per winning group, subject to the department
allocation rule in section 4.5.

Do not use a unique constraint on `(event_id, position)` because
multiple winners at the same position are allowed.

### 4.4 No automatic fourth-place award

Only positions 1, 2, and 3 receive points under the current rules. If a
result needs a special or unranked recognition later, model it as a
separate award type rather than inventing points.

### 4.5 Cross-department group policy --- unresolved business rule

The user has not yet confirmed whether one group may contain students
from different departments or how department points should be
distributed in that case.

**Safe initial implementation assumption:** all members of a winning
group must belong to the same department. Validate this when
creating/publishing the result. Store the winning entry's department ID
explicitly and verify that every member belongs to it.

If cross-department groups are later permitted, choose and document one
policy before enabling them: - award the department points to one
explicitly selected representing department; or - split the department
award using a defined allocation rule.

Do not silently award the full department score to every member's
department.

### 4.6 Penalty calculation

Department final score:

``` text
department_final_points =
  total_department_award_points
  - total_active_penalty_points
```

Penalty amounts are stored as positive numbers representing deductions.
Validate `points > 0`. Never store a negative penalty amount and
subtract it a second time.

Penalty entries are append-only. If an incorrect penalty must be
corrected, create a reversal/correction record with justification rather
than silently editing or deleting the original.

### 4.7 Score calculation source of truth

Recommended initial approach: calculate scores from active published
winner entries and active penalty records through SQL views or
parameterized aggregate queries.

Do not maintain a manually editable `total_points` field on students or
departments.

This avoids duplicate awards when an admin retries a publish request,
recalls a result, or republishes a corrected revision.

If performance later requires cached totals, add a rebuildable
materialized view or cache. It must always be reproducible from source
records.

------------------------------------------------------------------------

## 5. Leaderboards and award categories

### 5.1 Department leaderboard

For each department, return:

-   earned points from published results
-   active penalty deductions
-   final points
-   rank

Sort by final points descending. Define a deterministic tie rule: equal
points share the same rank (competition ranking: 1, 1, 3). Use
department name as a stable secondary display sort.

### 5.2 Individual leaderboard filters

Provide four public leaderboard modes:

1.  **Overall:** all published individual scores from onstage and
    offstage events, all genders.
2.  **Sargapradipa:** offstage events, all genders.
3.  **Kalapratibha:** onstage events, male students.
4.  **Kalathilakam:** onstage events, female students.

The exact official spellings of these three award names should be
confirmed before the public labels are finalized. Keep the internal
filter keys stable and separate from display labels.

A student's category score is the sum of their points from eligible
active published winner entries only. A student may appear on multiple
category leaderboards if their event participation qualifies for each
category.

### 5.3 Export

Every leaderboard filter must support CSV export with the same filters
and ordering as the visible leaderboard.

CSV columns: - rank - student ID / register number (only if public
policy permits; default: omit sensitive register number) - student
name - department - year - points

Department CSV: - rank - department - earned points - penalty points -
final points

Protect CSV generation from spreadsheet formula injection. Prefix values
beginning with `=`, `+`, `-`, or `@` where appropriate.

------------------------------------------------------------------------

## 6. Database schema

Use UUID primary keys, `timestamptz` timestamps, foreign keys, indexes,
and check constraints. Use migrations checked into source control. The
SQL below is a reference design; enum and trigger details may be adapted
to the chosen migration tooling.

### 6.1 PostgreSQL enums

``` sql
create type student_year as enum (
  'year_1', 'year_2', 'year_3', 'pg_1', 'pg_2'
);

create type student_gender as enum (
  'male', 'female', 'other', 'unspecified'
);

create type event_participation_type as enum ('individual', 'group');
create type event_stage_type as enum ('onstage', 'offstage');

create type event_status as enum (
  'scheduled', 'ongoing', 'delayed', 'completed', 'cancelled'
);

create type result_revision_status as enum (
  'draft', 'published', 'recalled', 'superseded'
);

create type announcement_type as enum (
  'general', 'delay', 'rescheduled', 'results', 'important', 'notice'
);

create type announcement_status as enum ('draft', 'published', 'archived');

create type admin_role as enum ('super_admin', 'admin', 'results_manager', 'schedule_manager');
```

### 6.2 `departments`

``` sql
create table departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null unique,
  display_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

Department code and name should be normalized and unique. Avoid using
department names as foreign keys.

### 6.3 `students`

``` sql
create table students (
  id uuid primary key default gen_random_uuid(),
  student_code text unique,
  full_name text not null,
  department_id uuid not null references departments(id),
  year student_year not null,
  gender student_gender not null default 'unspecified',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index students_name_idx on students (lower(full_name));
create index students_department_idx on students (department_id);
create index students_active_idx on students (is_active);
```

`student_code` should contain the college register/admission number if
one is available and approved for use. It is optional in the initial
design because the exact identifier availability is not confirmed. The
API must detect likely duplicates by name + department + year, but must
not automatically merge records based only on names.

There are deliberately no student photo columns or photo storage
references.

### 6.4 `events`

``` sql
create table events (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  name text not null,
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

create index events_type_idx on events (participation_type, stage_type);
create unique index events_external_source_idx
  on events (source_type, external_source_id)
  where external_source_id is not null;
```

Offstage items are loaded from the provided JSON dataset and imported
into PostgreSQL. The JSON file is an import source, not a live runtime
database. Onstage events can be created manually by admins.

### 6.5 `event_entries`

One entry represents one contestant or group competing in one event.

``` sql
create table event_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id),
  entry_label text,
  department_id uuid references departments(id),
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (id, event_id)
);
```

For an individual event, the entry has exactly one member. For a group
event, the entry has one or more members.

### 6.6 `event_entry_members`

``` sql
create table event_entry_members (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references event_entries(id) on delete restrict,
  student_id uuid not null references students(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (entry_id, student_id)
);

create index event_entry_members_student_idx
  on event_entry_members (student_id);
```

API validation must enforce: - individual event entry: exactly one
student - group event entry: at least one student - no duplicate student
in the same entry - group member department rule from section 4.5 - the
same student may participate in different events - a student should not
be entered twice in the same event unless a documented event-specific
rule allows it

For draft result entry, member counts can be validated in the service.
At publication, validate again within the transaction.

### 6.7 `result_revisions`

A revision is a complete version of an event's result. One event may
have multiple revisions over time.

``` sql
create table result_revisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id),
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
  supersedes_revision_id uuid references result_revisions(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, revision_number)
);

create unique index one_current_published_revision_per_event
  on result_revisions(event_id)
  where status = 'published';
```

Only one active published revision per event. Publishing a corrected
revision should atomically supersede the previous revision and make the
new revision active.

### 6.8 `result_winners`

One row is one winner entry. Multiple rows may share the same position
and revision.

``` sql
create table result_winners (
  id uuid primary key default gen_random_uuid(),
  revision_id uuid not null references result_revisions(id) on delete restrict,
  entry_id uuid not null references event_entries(id) on delete restrict,
  position smallint not null check (position in (1, 2, 3)),
  created_at timestamptz not null default now(),
  unique (revision_id, entry_id)
);

create index result_winners_revision_position_idx
  on result_winners (revision_id, position);
```

There is intentionally no unique `(revision_id, position)` constraint.
This supports multiple winners at the same position.

For a group event, each `result_winners` row references one group
`event_entries` record. For an individual event, it references an
individual entry.

### 6.9 `result_winner_recalls`

Supports recalling one winner entry without withdrawing the entire event
revision.

``` sql
create table result_winner_recalls (
  id uuid primary key default gen_random_uuid(),
  winner_id uuid not null references result_winners(id) on delete restrict,
  reason_code text not null,
  justification text not null check (length(trim(justification)) > 0),
  recalled_by uuid not null,
  recalled_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid
);
```

At most one active recall per winner should be enforced with a partial
unique index or transactional service check. A recalled winner is
excluded from public results and scoring. The original winner row
remains for history.

### 6.10 `department_penalties`

``` sql
create table department_penalties (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references departments(id),
  points numeric(8,2) not null check (points > 0),
  remarks text not null check (length(trim(remarks)) > 0),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  reverses_penalty_id uuid references department_penalties(id),
  correction_reason text
);

create index department_penalties_department_idx
  on department_penalties (department_id, created_at desc);
```

Store deductions as positive `points`. A reversal record must reference
the original penalty and contain a mandatory correction reason. Enforce
one reversal per original penalty in the API and preferably with a
partial unique index.

### 6.11 `schedule_items`

``` sql
create table schedule_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references events(id),
  title text not null,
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

create index schedule_date_idx on schedule_items (event_date, start_time);
create index schedule_status_idx on schedule_items (status);
```

Do not automatically mark an event delayed or completed based only on
scheduled time. Admins control operational status. If schedule items can
exist without an event record, `event_id` remains nullable.

### 6.12 `announcements`

``` sql
create table announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  type announcement_type not null default 'general',
  related_event_id uuid references events(id),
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

create index announcements_public_idx
  on announcements (status, published_at desc);
```

Announcement publication is separate from schedule status. A delay
notice should not itself mutate the schedule item unless the admin
explicitly updates both.

### 6.13 `result_templates`

``` sql
create table result_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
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
```

`layout_config` defines the position, font, alignment, maximum width,
line spacing and style for fields such as event title, position labels,
winner names and optional date. Validate this JSON against a strict Zod
schema. Only authorized admins can upload or change templates.

Store the original template image in Supabase Storage. Do not store
generated PNG output unless a future requirement explicitly asks for
archival poster storage.

### 6.14 `admin_profiles`

Supabase Auth owns credentials. This table stores application-level
admin roles.

``` sql
create table admin_profiles (
  user_id uuid primary key,
  display_name text not null,
  role admin_role not null default 'admin',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
```

`user_id` references the Supabase Auth user ID. Create admins through a
trusted administrative process; do not expose public admin registration.

### 6.15 `audit_logs`

``` sql
create table audit_logs (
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

create index audit_entity_idx
  on audit_logs (entity_type, entity_id, created_at desc);

create index audit_actor_idx
  on audit_logs (actor_user_id, created_at desc);
```

Audit logs are append-only. Restrict reads to authorized admins. Do not
write access tokens, passwords, service keys, or other secrets into
audit payloads.

### 6.16 Optional import tracking

``` sql
create table import_jobs (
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
```

Do not store uploaded JSON as the operational source of truth. Validate
and import its records into relational tables.

------------------------------------------------------------------------

## 7. API conventions

Base path:

``` text
/api/v1
```

### 7.1 General conventions

-   JSON request and response bodies unless an endpoint returns CSV or
    an uploaded file.
-   UUIDs in URL parameters.
-   ISO 8601 timestamps with timezone.
-   Dates as `YYYY-MM-DD`.
-   Times as `HH:mm:ss` or documented `HH:mm`.
-   Pagination uses `limit` and `cursor` or `page` and `limit`; use one
    consistent strategy. Recommended: `limit` + opaque cursor for large
    lists, simple page pagination for small admin tables.
-   Default page size: 25; maximum: 100.
-   Sort order must be explicit and stable.
-   Use `201` for creation, `200` for success, `204` for successful
    no-content operations.
-   Use `400` for malformed input, `401` for unauthenticated, `403` for
    unauthorized, `404` for missing records, `409` for state conflicts,
    `422` for semantically invalid data, and `500` for unexpected
    errors.
-   Add `Idempotency-Key` support to publish/recall/import endpoints to
    prevent duplicate actions on retries.
-   Every mutation response should return the updated record or
    operation summary.
-   Include a request/correlation ID in logs and error responses.

### 7.2 Standard error shape

``` json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request contains invalid fields.",
    "details": [
      {
        "field": "members",
        "message": "A group entry must contain at least one student."
      }
    ],
    "requestId": "request-id"
  }
}
```

Do not return stack traces or internal database details to clients.

------------------------------------------------------------------------

## 8. API endpoint catalogue

All `/admin` endpoints require an authenticated active admin and role
authorization. Public endpoints are read-only and return only
published/public-safe data.

### 8.1 Health and system

  ---------------------------------------------------------------------------
  Method            Endpoint          Access                Purpose
  ----------------- ----------------- --------------------- -----------------
  GET               `/health`         Public                Liveness check

  GET               `/ready`          Internal/monitoring   Database
                                                            readiness

  GET               `/meta`           Public                Public festival
                                                            metadata and
                                                            supported filter
                                                            keys
  ---------------------------------------------------------------------------

`/ready` must not disclose connection strings or secrets.

### 8.2 Authentication and admin profile

Authentication is handled by Supabase Auth on the client. The API
validates the bearer access token.

  ---------------------------------------------------------------------------------
  Method            Endpoint                  Access            Purpose
  ----------------- ------------------------- ----------------- -------------------
  GET               `/admin/me`               Admin             Return current
                                                                admin profile and
                                                                role

  GET               `/admin/admins`           Super admin       List admin accounts

  POST              `/admin/admins`           Super admin       Create/invite an
                                                                admin

  PATCH             `/admin/admins/:userId`   Super admin       Change role or
                                                                active status

  DELETE            `/admin/admins/:userId`   Super admin       Deactivate/revoke
                                                                application admin
                                                                access
  ---------------------------------------------------------------------------------

Prefer deactivation over deleting identity history. The API must not
accept a client-supplied `created_by` or actor ID; derive the actor from
the verified token.

### 8.3 Departments

  -------------------------------------------------------------------------------------------
  Method            Endpoint                          Access            Purpose
  ----------------- --------------------------------- ----------------- ---------------------
  GET               `/departments`                    Public            List active
                                                                        departments

  GET               `/admin/departments`              Admin             List all departments

  POST              `/admin/departments`              Admin             Create department

  PATCH             `/admin/departments/:id`          Admin             Edit department

  PATCH             `/admin/departments/:id/status`   Admin             Activate/deactivate
                                                                        department
  -------------------------------------------------------------------------------------------

Do not hard-delete a department referenced by students, results or
penalties.

### 8.4 Students

  ----------------------------------------------------------------------------------------
  Method            Endpoint                       Access            Purpose
  ----------------- ------------------------------ ----------------- ---------------------
  GET               `/students`                    Public            Search/list public
                                                                     student directory if
                                                                     enabled

  GET               `/students/:id`                Public            Student profile and
                                                                     published
                                                                     achievements

  GET               `/admin/students`              Admin             Search/filter
                                                                     students

  POST              `/admin/students`              Admin             Create student
                                                                     profile

  GET               `/admin/students/:id`          Admin             Full student record

  PATCH             `/admin/students/:id`          Admin             Update student
                                                                     details

  PATCH             `/admin/students/:id/status`   Admin             Activate/deactivate
                                                                     student

  GET               `/admin/students/lookup`       Admin             Search existing
                                                                     students while
                                                                     entering participants
  ----------------------------------------------------------------------------------------

Suggested student filters: - `q`: name or student code -
`departmentId` - `year` - `gender` - `isActive`

Student creation workflow: 1. Admin selects year. 2. Admin selects
department. 3. Admin selects gender. 4. Admin searches existing
students. 5. If no matching student exists, admin creates the profile.
6. The stable student UUID is used in all event entries and result
records.

Do not use the student's name as the foreign key. Name edits must not
break achievement history.

Public student profile response should include: - public student name -
department name - year - published competition achievements - event name
and stage/participation type - position - points earned - group member
names where appropriate

Do not expose internal admin notes, private identifiers, or audit
metadata on public profiles.

### 8.5 Events

  -------------------------------------------------------------------------------------------
  Method            Endpoint                          Access            Purpose
  ----------------- --------------------------------- ----------------- ---------------------
  GET               `/events`                         Public            List active events

  GET               `/events/:id`                     Public            Event detail and
                                                                        published result

  GET               `/admin/events`                   Admin             List/filter all
                                                                        events

  POST              `/admin/events`                   Admin             Create onstage/manual
                                                                        event

  GET               `/admin/events/:id`               Admin             Full event detail

  PATCH             `/admin/events/:id`               Admin             Update event metadata

  PATCH             `/admin/events/:id/status`        Admin             Activate/deactivate
                                                                        event

  POST              `/admin/events/import/validate`   Admin             Validate predefined
                                                                        events JSON

  POST              `/admin/events/import`            Admin             Import validated
                                                                        event JSON
  -------------------------------------------------------------------------------------------

Import must be safe to retry. Use `external_source_id` or a stable
source code for upsert matching. Report created, updated, skipped and
invalid rows. Never silently overwrite a manually edited event without a
documented import policy.

### 8.6 Event entries and participants

  ------------------------------------------------------------------------------------------
  Method            Endpoint                            Access            Purpose
  ----------------- ----------------------------------- ----------------- ------------------
  GET               `/admin/events/:eventId/entries`    Admin             List event entries

  POST              `/admin/events/:eventId/entries`    Admin             Create individual
                                                                          or group entry

  GET               `/admin/entries/:entryId`           Admin             Get entry and
                                                                          members

  PATCH             `/admin/entries/:entryId`           Admin             Edit
                                                                          label/department

  PUT               `/admin/entries/:entryId/members`   Admin             Replace member
                                                                          list

  DELETE            `/admin/entries/:entryId`           Admin             Remove unused
                                                                          draft entry
  ------------------------------------------------------------------------------------------

Example group entry request:

``` json
{
  "entryLabel": "Group A",
  "departmentId": "department-uuid",
  "memberStudentIds": [
    "student-uuid-1",
    "student-uuid-2",
    "student-uuid-3"
  ]
}
```

The API checks the event's participation type and member count. Do not
allow edits to entries referenced by published result history. For
corrections, create a new result revision and use a new or corrected
draft entry as appropriate.

### 8.7 Result drafts and winner entries

  ------------------------------------------------------------------------------------------------------
  Method            Endpoint                                         Access            Purpose
  ----------------- ------------------------------------------------ ----------------- -----------------
  GET               `/admin/events/:eventId/results`                 Results admin     List result
                                                                                       revisions

  POST              `/admin/events/:eventId/results`                 Results admin     Create draft
                                                                                       revision

  GET               `/admin/results/:revisionId`                     Results admin     Get
                                                                                       draft/revision
                                                                                       details

  PATCH             `/admin/results/:revisionId`                     Results admin     Edit draft
                                                                                       notes/metadata

  PUT               `/admin/results/:revisionId/winners`             Results admin     Replace draft
                                                                                       winner entries

  POST              `/admin/results/:revisionId/winners`             Results admin     Add a winner
                                                                                       entry

  PATCH             `/admin/results/:revisionId/winners/:winnerId`   Results admin     Edit draft winner
                                                                                       entry

  DELETE            `/admin/results/:revisionId/winners/:winnerId`   Results admin     Remove winner
                                                                                       from draft

  POST              `/admin/results/:revisionId/validate`            Results admin     Validate complete
                                                                                       result before
                                                                                       publication

  POST              `/admin/results/:revisionId/publish`             Results admin     Publish revision
                                                                                       transactionally
  ------------------------------------------------------------------------------------------------------

Recommended result draft payload:

``` json
{
  "notes": "Final verified results",
  "winners": [
    {
      "position": 1,
      "entryId": "group-entry-a-uuid"
    },
    {
      "position": 1,
      "entryId": "group-entry-b-uuid"
    },
    {
      "position": 2,
      "entryId": "group-entry-c-uuid"
    }
  ]
}
```

Multiple winners at the same position are represented by multiple winner
objects with the same `position`.

Publication validation: - event exists and is active - revision belongs
to event and is draft - each entry belongs to the same event - each
entry matches event participation type - individual entries have exactly
one member - group entries have at least one member - no duplicate
winner entry in the revision - only supported positions 1, 2, 3 - all
students and departments are valid - group department policy is
satisfied - no conflicting active publication - all required result
information is present

### 8.8 Recall, correction and restoration

  --------------------------------------------------------------------------------------------------------------
  Method            Endpoint                                                 Access            Purpose
  ----------------- -------------------------------------------------------- ----------------- -----------------
  POST              `/admin/results/:revisionId/recall`                      Results admin     Recall entire
                                                                                               published
                                                                                               revision

  POST              `/admin/results/:revisionId/winners/:winnerId/recall`    Results admin     Recall one winner
                                                                                               entry

  POST              `/admin/results/:revisionId/winners/:winnerId/restore`   Results admin     Restore a
                                                                                               previously
                                                                                               recalled winner,
                                                                                               if policy permits

  POST              `/admin/results/:revisionId/correct`                     Results admin     Create a new
                                                                                               draft revision
                                                                                               based on existing
                                                                                               revision

  GET               `/admin/results/:revisionId/history`                     Admin             Show revision and
                                                                                               recall history

  GET               `/admin/audit-logs`                                      Authorized admin  Search audit
                                                                                               history
  --------------------------------------------------------------------------------------------------------------

Recall request:

``` json
{
  "reasonCode": "incorrect_winner_information",
  "justification": "The submitted group member list included a student who did not participate.",
  "confirmation": true
}
```

Rules: - `justification` is mandatory and must be non-empty after
trimming. - `reasonCode` must be one of the configured allowed reasons
or `other`. - `confirmation` must be true. - Recall must be performed
only against an active published revision or active winner. - Recalling
an entire revision removes all its winners from public scoring. -
Recalling one winner removes only that winner's scoring impact. -
Preserve the original records and audit event. - Public APIs must stop
returning recalled content as active results. - A corrected revision
should be created as a new revision and published after validation. -
Use transactions and idempotency keys. - Do not expose internal
justification publicly. Public UI may show a neutral status such as
"Result temporarily withdrawn for verification."

### 8.9 Department penalties

  ---------------------------------------------------------------------------------------------
  Method            Endpoint                                Access            Purpose
  ----------------- --------------------------------------- ----------------- -----------------
  GET               `/admin/departments/:id/penalties`      Admin             List penalty
                                                                              history

  POST              `/admin/departments/:id/penalties`      Admin             Add penalty

  POST              `/admin/penalties/:penaltyId/reverse`   Admin             Reverse incorrect
                                                                              penalty

  GET               `/admin/penalties/:penaltyId`           Admin             Get penalty
                                                                              detail
  ---------------------------------------------------------------------------------------------

Create request:

``` json
{
  "points": 5,
  "remarks": "Penalty imposed for the documented rule violation."
}
```

Reverse request:

``` json
{
  "correctionReason": "The original penalty was entered against the wrong department."
}
```

Do not expose penalty justifications on public pages by default. The
department leaderboard can display aggregate penalty points
transparently.

### 8.10 Public leaderboards

  ---------------------------------------------------------------------------------------------------------
  Method            Endpoint                                            Access            Purpose
  ----------------- --------------------------------------------------- ----------------- -----------------
  GET               `/leaderboards/departments`                         Public            Department
                                                                                          ranking

  GET               `/leaderboards/individuals`                         Public            Overall
                                                                                          individual
                                                                                          ranking

  GET               `/leaderboards/individuals?filter=overall`          Public            Overall

  GET               `/leaderboards/individuals?filter=sargapradipa`     Public            Offstage, all
                                                                                          genders

  GET               `/leaderboards/individuals?filter=kalapratibha`     Public            Onstage, male

  GET               `/leaderboards/individuals?filter=kalathilakam`     Public            Onstage, female

  GET               `/leaderboards/departments/export.csv`              Public            Department CSV

  GET               `/leaderboards/individuals/export.csv?filter=...`   Public            Filtered
                                                                                          individual CSV
  ---------------------------------------------------------------------------------------------------------

Optional query parameters: - `departmentId` - `year` - `limit` -
`cursor`

The leaderboard API must aggregate only active winner entries from
currently published revisions and subtract active penalty amounts for
department totals.

### 8.11 Schedule

  -----------------------------------------------------------------------------------------------
  Method            Endpoint                            Access            Purpose
  ----------------- ----------------------------------- ----------------- -----------------------
  GET               `/schedule`                         Public            Public schedule

  GET               `/schedule/:id`                     Public            Public schedule item

  GET               `/admin/schedule`                   Schedule admin    Full schedule

  POST              `/admin/schedule`                   Schedule admin    Create schedule item

  PATCH             `/admin/schedule/:id`               Schedule admin    Edit
                                                                          date/time/venue/title

  PATCH             `/admin/schedule/:id/status`        Schedule admin    Update operational
                                                                          status

  DELETE            `/admin/schedule/:id`               Schedule admin    Archive/remove an
                                                                          unused draft item

  POST              `/admin/schedule/import/validate`   Schedule admin    Validate schedule JSON

  POST              `/admin/schedule/import`            Schedule admin    Import schedule JSON
  -----------------------------------------------------------------------------------------------

Status values: - `scheduled` - `ongoing` - `delayed` - `completed` -
`cancelled`

Do not infer status from time. A scheduled event remains scheduled until
an admin changes its status.

Schedule import should support validation preview and safe upsert. Do
not replace all existing schedule data unless the admin explicitly
chooses a full replacement operation and sees a confirmation summary.

### 8.12 Announcements

  ------------------------------------------------------------------------------------------
  Method            Endpoint                             Access            Purpose
  ----------------- ------------------------------------ ----------------- -----------------
  GET               `/announcements`                     Public            Published active
                                                                           announcements

  GET               `/announcements/:id`                 Public            Published
                                                                           announcement
                                                                           detail

  GET               `/admin/announcements`               Admin             List all
                                                                           announcements

  POST              `/admin/announcements`               Admin             Create draft
                                                                           announcement

  PATCH             `/admin/announcements/:id`           Admin             Edit announcement

  POST              `/admin/announcements/:id/publish`   Admin             Publish
                                                                           announcement

  POST              `/admin/announcements/:id/archive`   Admin             Archive
                                                                           announcement
  ------------------------------------------------------------------------------------------

Types: - `general` - `delay` - `rescheduled` - `results` - `important` -
`notice`

Announcements have title, body, type, optional related event, priority,
status, publication time and optional expiry. Only published,
non-expired announcements are public.

### 8.13 Result template management

  ---------------------------------------------------------------------------------------------------
  Method            Endpoint                                 Access            Purpose
  ----------------- ---------------------------------------- ----------------- ----------------------
  GET               `/result-template`                       Public            Get active template
                                                                               metadata and safe
                                                                               asset URL

  GET               `/admin/result-templates`                Admin             List templates

  POST              `/admin/result-templates/upload-url`     Admin             Create signed upload
                                                                               URL

  POST              `/admin/result-templates`                Admin             Register uploaded
                                                                               template and layout

  PATCH             `/admin/result-templates/:id`            Admin             Update template
                                                                               layout/configuration

  POST              `/admin/result-templates/:id/activate`   Admin             Set active template

  DELETE            `/admin/result-templates/:id`            Admin             Deactivate/delete
                                                                               unused template
  ---------------------------------------------------------------------------------------------------

Template layout is JSON validated by Zod. The API returns the image
asset URL and layout configuration to the browser. The browser uses
Canvas to render a selected published result and downloads a PNG. Do not
let clients supply arbitrary remote image URLs for template rendering;
use trusted storage paths and signed/public URLs.

### 8.14 Public result poster data

  -------------------------------------------------------------------------------------------
  Method            Endpoint                              Access            Purpose
  ----------------- ------------------------------------- ----------------- -----------------
  GET               `/events/:eventId/published-result`   Public            Get active
                                                                            published result
                                                                            for poster
                                                                            generation

  GET               `/results/:revisionId/poster-data`    Public            Get safe
                                                                            structured data
                                                                            for a published
                                                                            revision
  -------------------------------------------------------------------------------------------

Poster data should contain event title, stage/type, winner positions,
group labels and participant names. It must not include private admin
notes, recall justifications or internal IDs beyond what the client
needs.

------------------------------------------------------------------------

## 9. API payload examples

### 9.1 Create student

``` json
{
  "fullName": "Akash Kumar",
  "studentCode": "COLLEGE-REGISTER-NO",
  "departmentId": "department-uuid",
  "year": "year_1",
  "gender": "male"
}
```

The `studentCode` example is a placeholder. Do not require it unless the
college provides a stable identifier and approves its use.

### 9.2 Create a group entry

``` json
{
  "entryLabel": "Group A",
  "departmentId": "department-uuid",
  "memberStudentIds": [
    "student-uuid-1",
    "student-uuid-2",
    "student-uuid-3"
  ]
}
```

### 9.3 Add multiple winners at the same position

``` json
{
  "winners": [
    { "position": 1, "entryId": "entry-group-a" },
    { "position": 1, "entryId": "entry-group-b" },
    { "position": 2, "entryId": "entry-group-c" },
    { "position": 2, "entryId": "entry-group-d" },
    { "position": 3, "entryId": "entry-group-e" }
  ]
}
```

### 9.4 Public student profile

``` json
{
  "id": "student-uuid",
  "fullName": "Akash Kumar",
  "department": {
    "id": "department-uuid",
    "name": "Computer Science"
  },
  "year": "year_1",
  "achievements": [
    {
      "eventId": "event-uuid",
      "eventName": "Group Dance",
      "participationType": "group",
      "stageType": "onstage",
      "position": 1,
      "individualPoints": 5,
      "entryLabel": "Group A",
      "members": ["Akash Kumar", "Student B", "Student C"]
    }
  ],
  "totalIndividualPoints": 5
}
```

Only active published winner entries should be included.

------------------------------------------------------------------------

## 10. Transaction and consistency rules

### 10.1 Publish result transaction

Publishing must run in one database transaction:

1.  Lock the result revision row.
2.  Verify it is a draft.
3.  Validate event, entries, membership, positions and department
    allocation.
4.  Verify there is no other active published revision for the event, or
    explicitly supersede it as part of a correction workflow.
5.  Mark the revision published and record actor/time.
6.  If replacing a prior published revision, mark the previous revision
    superseded in the same transaction.
7.  Write audit log.
8.  Commit.
9.  Emit/trigger a public-safe result update after commit.

A failed step must roll back all changes.

### 10.2 Recall result transaction

1.  Lock the active published revision or winner.
2.  Verify it is currently active and not already recalled.
3.  Validate reason and justification.
4.  Record recall metadata or insert winner recall record.
5.  Update the active result state.
6.  Write audit log.
7.  Commit.
8.  Emit public-safe update after commit.

Since leaderboards are derived from active published data, recalled
points disappear automatically. If cached score tables are introduced
later, update or invalidate them transactionally.

### 10.3 Idempotency

For publish, recall, import, and penalty operations: - accept an
`Idempotency-Key` - store or otherwise safely deduplicate request
outcomes - repeated identical requests must not duplicate records or
score effects - return the original outcome when a key is replayed

### 10.4 Concurrency

Use database constraints and row locks for publication/recall. Frontend
disabled buttons are not a concurrency control mechanism.

------------------------------------------------------------------------

## 11. Realtime design

Supabase Realtime should broadcast changes relevant to public visitors.

Recommended public subscriptions: - schedule item insert/update/delete -
published announcement insert/update - result publication/recall state
changes (or a dedicated public-safe event table)

Do not subscribe public clients to raw admin/audit tables.

On receiving a realtime event, the client should invalidate/refetch the
corresponding API query. Realtime is a notification mechanism, not the
authoritative data payload. On page load and reconnect, fetch the
current state through public API endpoints.

If table-level Realtime permissions are difficult to constrain safely,
use a dedicated public event/outbox table containing only: - event
type - public entity ID - public version/update timestamp

Do not put admin justifications or private fields in this table.

------------------------------------------------------------------------

## 12. JSON import specifications

### 12.1 Event JSON import

The import pipeline: 1. Receive JSON payload or uploaded file. 2.
Validate JSON shape and field types. 3. Validate required stable event
IDs/codes. 4. Validate event classification values. 5. Detect duplicates
within the file. 6. Compare with existing database records. 7. Return a
dry-run report. 8. On confirmation, upsert records in a transaction. 9.
Record `import_jobs` summary and audit log.

Example input shape:

``` json
{
  "events": [
    {
      "sourceId": "OFF-001",
      "name": "Essay Writing",
      "participationType": "individual",
      "stageType": "offstage"
    }
  ]
}
```

The actual importer must adapt to the college's supplied JSON structure.
Do not assume this example is the final source format.

### 12.2 Schedule JSON import

Use the same validate-preview-confirm workflow. Validate date/time,
venue, event references and status. A schedule import must not silently
erase manual edits. Define whether matching records are skipped,
updated, or explicitly replaced.

### 12.3 Import safety

-   Set file size and row count limits.
-   Reject malformed JSON.
-   Escape or safely render imported strings.
-   Never execute imported values as code.
-   Return row-level validation errors.
-   Make imports repeatable using stable source IDs.
-   Record who imported the file and when.

------------------------------------------------------------------------

## 13. Result template and poster rendering contract

The backend manages the official template asset and configuration. The
frontend performs rendering.

Suggested `layout_config` shape:

``` json
{
  "canvas": {
    "width": 2000,
    "height": 2800
  },
  "fields": {
    "eventTitle": {
      "x": 1000,
      "y": 500,
      "maxWidth": 1700,
      "fontFamily": "Arial",
      "fontSize": 72,
      "fontWeight": "bold",
      "align": "center"
    },
    "winnerNames": {
      "x": 1000,
      "y": 1100,
      "maxWidth": 1700,
      "fontFamily": "Arial",
      "fontSize": 48,
      "lineHeight": 1.3,
      "align": "center"
    }
  }
}
```

This is an example contract, not a final college template layout.

Canvas renderer requirements: - render at the template's original
dimensions - support multiple winners at the same position - support
group labels and multiple student names - wrap long names and text -
prevent text from escaping configured bounds - handle fewer than three
positions - preserve image aspect ratio and resolution - provide preview
and PNG download - use safe text values from the published-result API -
do not save generated images on the server by default

------------------------------------------------------------------------

## 14. Authorization matrix

  ----------------------------------------------------------------------------------
  Capability                Super admin          Admin        Results       Schedule
                                                              manager        manager
  ---------------------- -------------- -------------- -------------- --------------
  Manage admin accounts             Yes             No             No             No

  Manage                            Yes            Yes           Read           Read
  departments/students                                                

  Manage events/entries             Yes            Yes            Yes           Read

  Draft/edit results                Yes            Yes            Yes             No

  Publish/recall results            Yes            Yes            Yes             No

  Manage penalties                  Yes            Yes             No             No

  Manage schedules                  Yes            Yes             No            Yes

  Manage announcements              Yes            Yes       Optional            Yes

  Manage result                     Yes            Yes            Yes             No
  templates                                                           

  Read audit logs                   Yes     Restricted   Own relevant   Own relevant
                                                              actions        actions
  ----------------------------------------------------------------------------------

The user has not finalized admin count or role separation. This role
model is a sensible default. If the college wants one administrator, the
same model can operate with one super-admin account.

Every authorization decision must be enforced by the API, not just the
user interface.

------------------------------------------------------------------------

## 15. Security requirements

-   Verify Supabase JWT signature, issuer, audience and expiry.
-   Check `admin_profiles.is_active` for every protected request.
-   Apply role-based authorization.
-   Use parameterized SQL/ORM queries.
-   Validate every input with Zod.
-   Enforce maximum body and upload sizes.
-   Rate-limit login-sensitive and public search endpoints.
-   Use secure HTTPS.
-   Configure CORS for the actual frontend origin(s), not wildcard
    credentials.
-   Avoid logging personal data unnecessarily.
-   Do not expose register numbers publicly by default.
-   Sanitize user-provided text at rendering boundaries; prevent stored
    XSS.
-   Protect CSV export against formula injection.
-   Validate uploaded MIME type and file signature, not just extension.
-   Restrict template uploads to supported raster formats.
-   Use signed upload URLs and storage path ownership checks.
-   Keep service-role key server-side.
-   Enable RLS and deny public writes.
-   Back up PostgreSQL and test restore procedures.
-   Use soft deactivation for students, departments and events
    referenced by historical records.

------------------------------------------------------------------------

## 16. Database views / aggregate query design

Create views or parameterized queries for leaderboard aggregation.

### 16.1 Individual points

Conceptual query:

``` sql
select
  s.id as student_id,
  s.full_name,
  s.department_id,
  s.year,
  s.gender,
  coalesce(sum(
    case rw.position
      when 1 then 5
      when 2 then 3
      when 3 then 1
    end
  ), 0) as individual_points
from students s
join event_entry_members eem on eem.student_id = s.id
join event_entries ee on ee.id = eem.entry_id
join result_winners rw on rw.entry_id = ee.id
join result_revisions rr on rr.id = rw.revision_id
where rr.status = 'published'
  and not exists (
    select 1
    from result_winner_recalls rwr
    where rwr.winner_id = rw.id
      and rwr.restored_at is null
  )
group by s.id;
```

In production, ensure the query also filters the active revision and
handles revision supersession consistently. The partial unique active
publication index and revision state model should make this unambiguous.

The query above demonstrates individual point allocation. It
intentionally does not use department points.

### 16.2 Stage/gender category filters

Apply category predicates through the associated event: - overall: no
stage/gender restriction - Sargapradipa: `stage_type = 'offstage'` -
Kalapratibha: `stage_type = 'onstage' AND gender = 'male'` -
Kalathilakam: `stage_type = 'onstage' AND gender = 'female'`

### 16.3 Department points

Individual event department points: - 1st: 5 - 2nd: 3 - 3rd: 1

Group event department points: - 1st: 10 per winning group - 2nd: 6 per
winning group - 3rd: 2 per winning group

Use the event participation type and one department allocation per
winner entry. Do not derive department points by multiplying the student
points by group member count.

Department final points subtract active penalties after aggregating
awards.

Before implementation, write integration tests for these calculations,
including multiple same-position winners, different group sizes,
recalled winner entries, recalled whole revisions, corrections, and
penalties.

------------------------------------------------------------------------

## 17. Operational logging, monitoring and backups

-   Use structured JSON logs.
-   Include request ID, route, status, duration and actor ID where
    applicable.
-   Avoid logging request bodies for sensitive admin operations unless
    carefully redacted.
-   Track API error rate and latency.
-   Track failed imports and failed result publications.
-   Alert on repeated authentication failures and unexpected server
    errors.
-   Enable managed database backups.
-   Define a restore procedure and test it before festival launch.
-   Keep schema migrations in version control.
-   Run migrations as a controlled deployment step, not on every
    serverless request.

------------------------------------------------------------------------

## 18. Suggested project structure

``` text
mamo-finearts/
├── apps/
│   ├── web/
│   │   └── src/
│   │       ├── public/
│   │       ├── admin/
│   │       ├── components/
│   │       ├── hooks/
│   │       └── services/
│   └── api/
│       └── src/
│           ├── app.ts
│           ├── server.ts
│           ├── config/
│           ├── plugins/
│           │   ├── auth.ts
│           │   ├── database.ts
│           │   └── rate-limit.ts
│           ├── middleware/
│           ├── modules/
│           │   ├── admins/
│           │   ├── departments/
│           │   ├── students/
│           │   ├── events/
│           │   ├── entries/
│           │   ├── results/
│           │   ├── scoring/
│           │   ├── penalties/
│           │   ├── leaderboards/
│           │   ├── schedule/
│           │   ├── announcements/
│           │   ├── templates/
│           │   ├── imports/
│           │   └── audit/
│           ├── schemas/
│           └── utils/
├── packages/
│   └── shared/
│       ├── types/
│       ├── constants/
│       └── validation/
├── supabase/
│   ├── migrations/
│   ├── seed/
│   └── config.toml
├── data/
│   ├── predefined-events.json
│   └── schedule.json
├── docs/
│   └── backend.md
└── README.md
```

Use a shared package for API types and validation primitives where
appropriate. Do not make the browser import server-only modules.

------------------------------------------------------------------------

## 19. Testing plan and acceptance criteria

### 19.1 Student management

-   Admin can create a student profile using year, department, gender
    and name.
-   Admin can search and reuse existing students.
-   Duplicate-looking names trigger a warning, not an automatic merge.
-   Student name edits do not break historical results.
-   Public profile displays all active published achievements.

### 19.2 Individual result

-   One student can be awarded first, second or third.
-   Individual and department scores match the scoring table.
-   A result draft does not affect public scores.
-   Publishing updates the public result and leaderboard.

### 19.3 Group result

-   Group entry accepts multiple students.
-   Different group sizes are supported.
-   Multiple winner entries can share first, second or third place.
-   Each group member gets the correct individual points.
-   Department receives one group award per winning group.
-   No duplicate member or duplicate winner entry is accepted.
-   Cross-department group behavior follows the configured policy.

### 19.4 Recall and correction

-   Recall requires a reason and non-empty justification.
-   Recalling one winner does not withdraw other valid winners.
-   Recalling a whole revision removes all its active score
    contributions.
-   Original history remains available to authorized admins.
-   Corrected result can be created and published as a new revision.
-   Repeated recall requests cannot reverse points twice.
-   Public endpoints no longer return recalled results as active.

### 19.5 Penalties

-   Penalty amount must be positive.
-   Remarks are mandatory.
-   Department leaderboard reflects deductions.
-   Penalty correction creates a reversal record.
-   Original penalty history remains intact.

### 19.6 Schedule and announcements

-   JSON imports validate before committing.
-   Admin edits persist in PostgreSQL.
-   Status changes appear publicly without redeployment.
-   Announcements can be drafted, published and archived.
-   Expired/unpublished announcements are not public.
-   Realtime update causes clients to refetch.
-   Page refresh always loads current data.

### 19.7 Poster template

-   Admin can upload and activate a template.
-   Layout configuration is validated.
-   Public result data is limited to published results.
-   Canvas output supports long names and multiple winners.
-   Downloaded PNG uses the intended original resolution.
-   No student photo feature exists.

------------------------------------------------------------------------

## 20. Decisions to confirm before production

The architecture can be implemented with safe defaults, but these
business details should be confirmed with the college:

1.  **Cross-department group winners:** Are mixed-department groups
    allowed? If yes, how are department points allocated?
2.  **Official award spellings:** Confirm the public spelling of
    Sargapradipa, Kalapratibha and Kalathilakam.
3.  **Student identifier:** Is there a stable register/admission number
    that should be stored and used to prevent duplicate student
    profiles?
4.  **Public student directory:** Should all students be searchable
    publicly, or should profiles only be reachable by clicking a student
    in a result/leaderboard?
5.  **Admin roles:** Is one super-admin sufficient initially, or does
    the college require separate result, schedule and general admin
    accounts?
6.  **Tied positions:** Confirm that every tied winner receives the full
    points for that position, rather than splitting points between tied
    winners. The current design assumes full points for each winner.
7.  **Department penalties:** Confirm whether a penalty can be reversed
    only by a super-admin or by any authorized admin.
8.  **Result visibility after recall:** The recommended public behavior
    is to hide recalled winner details from active results and show a
    neutral withdrawal notice where appropriate.

These are policy decisions, not blockers to creating the core schema and
API scaffolding. Use the stated defaults until the college confirms
otherwise.

------------------------------------------------------------------------

## 21. Implementation order

1.  Create migrations, enums, constraints and seed departments.
2.  Configure Supabase Auth and admin profile authorization.
3.  Implement department and student APIs.
4.  Implement event JSON validation/import and manual onstage event
    management.
5.  Implement event entries and group membership.
6.  Implement result drafts and multiple winner entries.
7.  Implement scoring queries and leaderboard tests.
8.  Implement publish, recall, correction, audit and idempotency.
9.  Implement department penalties and reversals.
10. Implement schedule and announcement APIs and Realtime notifications.
11. Implement template storage metadata and poster data endpoint.
12. Add CSV exports, security review, backups and deployment checks.

**Do not start with the poster generator or dashboard polish.** The
correctness of student identity, event entries, result revisions and
scoring is the foundation. Build and test those first.

------------------------------------------------------------------------

## 22. Final backend acceptance definition

The backend is ready when:

-   Admins can manage the festival's core data without code changes or
    redeployment.
-   Student profiles are stable and reused across competitions.
-   Individual and group entries are represented correctly.
-   Multiple winners at the same position are supported.
-   Draft, publish, recall, correction and republication work with
    complete audit history.
-   Scoring is correct and reproducible from source records.
-   Penalties require justification and are reflected in department
    rankings.
-   Public APIs expose only published, safe data.
-   Schedule and announcements update without redeployment.
-   Template metadata and published result data are available for
    client-side PNG generation.
-   CSV exports match the visible leaderboard filters.
-   Database constraints and integration tests prevent duplicate or
    inconsistent scoring.
