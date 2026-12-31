# Implementation Status (`implemented.md`)

Cross-check of the current codebase against [backend_1__538576d9.md](file:///home/akshayka/Documents/Gulrang/public/assets/aistudio/backend_1__538576d9.md) (`backend.md`), reflecting what is implemented, how each module behaves in **Preview (in-memory)** vs **Supabase (PostgreSQL + Auth + Storage + Realtime)** mode, and known gaps.

---

## 1. Architecture & Runtime Stack (`backend.md` §1–2)

| Spec Requirement | Status | Implementation Notes |
| --- | --- | --- |
| Fastify + TypeScript REST API (`/api/v1`) | **Implemented** | [server.ts](file:///home/akshayka/Documents/Gulrang/server.ts), [app.ts](file:///home/akshayka/Documents/Gulrang/src/server/app.ts), [apiRoutes.ts](file:///home/akshayka/Documents/Gulrang/src/server/routes/apiRoutes.ts) |
| Stateless Vercel serverless adapter | **Implemented** | [api/index.ts](file:///home/akshayka/Documents/Gulrang/api/index.ts), [vercel.json](file:///home/akshayka/Documents/Gulrang/vercel.json) |
| Zod request/payload validation | **Implemented** | [validation.ts](file:///home/akshayka/Documents/Gulrang/src/shared/validation.ts) |
| Frontend web app (`apps/web`) | **Not in repo** | Backend-only API service (per [README.md](file:///home/akshayka/Documents/Gulrang/README.md)); OpenAPI 3.1 contract served at `GET /api/v1/openapi.json` |
| No student photo fields or buckets | **Implemented** | Zero photo columns on `students`; only `result-templates` Storage bucket exists |
| On-demand poster PNG without server storage | **Implemented (Extended)** | Both JSON poster data endpoints and on-demand in-memory PNG rendering endpoints (`posterRenderer.ts`) using `Result_Template.png` |

---

## 2. Database Schema, Views, RLS & Storage (`backend.md` §6, §16)

All schema elements from `backend.md` §6 and §16 are defined in [001_initial_schema.sql](file:///home/akshayka/Documents/Gulrang/supabase/migrations/001_initial_schema.sql) and applied to the connected Supabase project (`db.jskirpdsfbzsofmqfnhc.supabase.co`):

- **Enums (§6.1)**: `student_year`, `student_gender`, `event_participation_type`, `event_stage_type`, `event_status`, `result_revision_status`, `announcement_type`, `announcement_status`, `admin_role`.
- **Tables (§6.2–6.16)**: `departments`, `students`, `events`, `event_entries`, `event_entry_members`, `result_revisions`, `result_winners`, `result_winner_recalls`, `department_penalties`, `schedule_items`, `announcements`, `result_templates`, `admin_profiles`, `audit_logs`, `import_jobs`, plus `idempotency_keys` and `public_realtime_events`.
- **Constraints & Triggers**:
  - `one_current_published_revision_per_event` partial unique index (`status = 'published'`).
  - No `(revision_id, position)` unique constraint on `result_winners` (allows multiple winners at the same position).
  - `one_active_recall_per_winner` partial unique index (`restored_at is null`).
  - `one_reversal_per_penalty` partial unique index (`reverses_penalty_id is not null`).
  - `one_active_result_template` partial unique index (`is_active = true`).
  - `audit_logs_immutable` and `department_penalties_immutable` triggers (`prevent_mutation()`).
  - `set_updated_at` triggers across mutable tables.
- **Derived Scoring Views (§16)**:
  - `active_published_winners` (excludes non-published revisions and active un-restored winner recalls).
  - `department_leaderboard_view` (aggregates earned points minus active non-reversed penalties with `rank()`).
  - `individual_points_by_student_view` (computes `overall_points`, `sargapradipa_points`, `kalapratibha_points`, `kalathilakam_points`).
- **RLS & Realtime (§2.3, §11)**:
  - RLS enabled on all 17 tables; public select policies only on `departments` (`is_active = true`), `schedule_items`, `announcements` (`published` + non-expired), `public_realtime_events`, and `result_templates` (`is_active = true`).
  - `supabase_realtime` publication includes `schedule_items`, `announcements`, and `public_realtime_events`.
- **Storage (§6.13)**:
  - `result-templates` public bucket (`10 MiB` limit; `image/png`, `image/jpeg`, `image/webp`); `Result_Template.png` uploaded at `official/Result_Template.png` and registered as active in `result_templates`.
- **Seed Data**:
  - [seed.sql](file:///home/akshayka/Documents/Gulrang/supabase/seed.sql) seeds 6 departments (`CS`, `ENG`, `COM`, `ECO`, `MAL`, `PHY`) and 4 schedule items (`SCH-001`, `SCH-002`, `SCH-003`, `SCH-005`).
  - Per updated requirement, **offstage items are not pre-seeded** in [seed.ts](file:///home/akshayka/Documents/Gulrang/src/server/store/seed.ts) or [seed.sql](file:///home/akshayka/Documents/Gulrang/supabase/seed.sql); both onstage and offstage events are added manually via `POST /api/v1/admin/events` (while JSON import remains available).

---

## 3. Scoring Rules & Leaderboards (`backend.md` §4–5)

| Feature | Status | Implementation Notes |
| --- | --- | --- |
| Centralized scoring constants (`5/3/1` individual, `5/3/1` member & `10/6/2` dept group) | **Implemented** | [scoring.ts](file:///home/akshayka/Documents/Gulrang/src/shared/scoring.ts) (`INDIVIDUAL_SCORING`, `GROUP_SCORING`) and SQL view `active_published_winners` |
| Multiple winners at same position | **Implemented** | Each tied entry awards full individual points to its members and one department award per winning entry |
| Same-department group membership policy (§4.5) | **Implemented** | Enforced in `validateEntryMembership` ([festivalService.ts](file:///home/akshayka/Documents/Gulrang/src/server/store/festivalService.ts)) and `supabaseOps.createEventEntry` |
| Deterministic competition ranking (`1, 1, 3`) + name tie-break | **Implemented** | `applyCompetitionRanking` in [scoring.ts](file:///home/akshayka/Documents/Gulrang/src/shared/scoring.ts) |
| Department leaderboard (`GET /leaderboards/departments`) | **Implemented** | Works in both Supabase (`department_leaderboard_view`) and Preview mode |
| Individual leaderboards (`overall`, `sargapradipa`, `kalapratibha`, `kalathilakam`) | **Implemented** | Works in both Supabase (`individual_points_by_student_view`) and Preview mode; supports `departmentId`, `year`, `limit` |
| CSV exports with formula-injection protection (`=`, `+`, `-`, `@`, `\t`, `\r`) | **Implemented** | `escapeCsvCell` in [scoring.ts](file:///home/akshayka/Documents/Gulrang/src/shared/scoring.ts); omits `studentCode` from public CSV |

---

## 4. API Endpoints & Module Coverage (`backend.md` §7–12)

### 4.1 System, Auth & Admins (§8.1–8.2, §14)
- `GET /`, `GET /api/v1/health`, `GET /api/v1/ready`, `GET /api/v1/meta`, `GET /api/v1/openapi.json` — **Implemented** (Supabase + Preview).
- `GET /api/v1/realtime/stream` (SSE) — **Implemented** (in-process `RealtimeHub`, also writes `public_realtime_events` when Supabase is configured).
- Auth & RBAC (`super_admin`, `admin`, `results_manager`, `schedule_manager`) — **Implemented** in [auth.ts](file:///home/akshayka/Documents/Gulrang/src/server/auth.ts):
  - Supabase JWT verification via `supabase.auth.getUser(token)` + `admin_profiles.is_active` check.
  - Preview-mode first-run `scrypt` passcode claim (`POST /auth/preview/claim`), login (`POST /auth/preview/login`), status (`GET /auth/status`), HMAC bearer tokens.
- `GET /admin/me`, `GET /admin/admins`, `POST /admin/admins`, `PATCH /admin/admins/:userId`, `DELETE /admin/admins/:userId` — **Implemented** (Supabase + Preview).

### 4.2 Departments & Students (§8.3–8.4)
- `GET /departments`, `GET /admin/departments`, `POST /admin/departments`, `PATCH /admin/departments/:id`, `PATCH /admin/departments/:id/status` — **Implemented** (Supabase + Preview).
- `GET /students`, `GET /students/:id`, `GET /admin/students`, `GET /admin/students/lookup`, `GET /admin/students/:id`, `POST /admin/students`, `PATCH /admin/students/:id`, `PATCH /admin/students/:id/status` — **Implemented** (Supabase + Preview).
  - Public endpoints strip `studentCode`.
  - Duplicate warning (`name + department + year`) returned on creation without auto-merging.
  - Note: In `getPublicStudentProfile` (Supabase mode), `achievements[].members` currently returns `[]` rather than querying co-members.

### 4.3 Events, Entries, Results, Recalls & Penalties (§8.5–8.9)
- `GET /events`, `GET /events/:id`, `GET /events/:eventId/published-result`, `GET /admin/events`, `GET /admin/events/:id`, `POST /admin/events`, `PATCH /admin/events/:id`, `PATCH /admin/events/:id/status` — **Implemented**.
  - Note: `GET /admin/events/:id`, `POST /admin/events/import/validate`, and `POST /admin/events/import` currently route to `previewState` in `festivalService.ts` (though `supabaseOps.importEvents` exists in `supabaseOps.ts`).
- `GET/POST /admin/events/:eventId/entries`, `GET/PATCH/DELETE /admin/entries/:entryId`, `PUT /admin/entries/:entryId/members` — **Implemented** in Preview mode; `createEventEntry` and `supabaseOps.listEventEntries` implemented for Supabase, while `getEntryById`, `updateEventEntry`, `replaceEntryMembers`, `deleteUnusedEntry` are currently Preview-only in `festivalService.ts`.
- Result revisions (`GET/POST /admin/events/:eventId/results`, `GET/PATCH /admin/results/:revisionId`, `PUT/POST/PATCH/DELETE .../winners`, `validate`, `publish`, `recall`, `winners/:winnerId/recall`, `winners/:winnerId/restore`, `correct`, `history`) — **Implemented** in Preview mode (all lifecycle, validation, idempotency, recall/restore, and supersession rules enforced and tested); in `festivalService.ts`, these revision mutations/queries currently operate on `previewState` rather than Supabase SQL transactions (read-side `supabaseOps.hydrateRevision`, `supabaseOps.listEventRevisions`, `supabaseOps.getPublicEventDetail`, and `supabaseOps.getPosterDataByRevision` are implemented for Supabase).
- Penalties (`GET/POST /admin/departments/:id/penalties`, `GET /admin/penalties/:penaltyId`, `POST /admin/penalties/:penaltyId/reverse`) — **Implemented** in Preview mode; `supabaseOps.listDepartmentPenalties` implemented for Supabase, while penalty writes in `festivalService.ts` are currently Preview-only.

### 4.4 Schedule, Announcements, Audit Logs & Import Jobs (§8.8, §8.11–8.12)
- Schedule (`GET /schedule`, `GET /schedule/:id`, `GET/POST /admin/schedule`, `PATCH /admin/schedule/:id`, `PATCH /admin/schedule/:id/status`, `DELETE /admin/schedule/:id`, `POST /admin/schedule/import/validate`, `POST /admin/schedule/import`) — **Implemented** in Preview mode (`supabaseOps.listSchedule` exists but `festivalService.listSchedule` and schedule writes are currently Preview-only).
- Announcements (`GET /announcements`, `GET /announcements/:id`, `GET/POST /admin/announcements`, `PATCH /admin/announcements/:id`, `publish`, `archive`) — **Implemented** in Preview mode (`supabaseOps.listAnnouncements` exists but `festivalService.listAnnouncements` and announcement writes are currently Preview-only).
- `GET /admin/audit-logs` & `GET /admin/import-jobs` — **Implemented** (Supabase + Preview).

### 4.5 Result Templates & Result Poster Downloads (§8.13–8.14, §13 + Project Requirements)
- `GET /result-template` & `GET /result-template/image` — **Implemented** (Supabase + Preview), configured for `Result_Template.png` (`2438x2975`, `image/png`).
- `GET /admin/result-templates`, `POST /admin/result-templates/upload-url`, `POST /admin/result-templates`, `PATCH /admin/result-templates/:id`, `POST /admin/result-templates/:id/activate`, `DELETE /admin/result-templates/:id` — **Implemented** (`listTemplates`, `getActiveTemplate`, `createSignedTemplateUploadUrl`, `deleteTemplate` support Supabase; `registerTemplate`, `updateTemplate`, `activateTemplate` are currently Preview-only in `festivalService.ts`).
- `GET /events/:eventId/published-result` & `GET /results/:revisionId/poster-data` — **Implemented** (Supabase + Preview), returning ordered `placements` (`1st` -> `2nd` -> `3rd`):
  - **Individual items**: `{fullName}, {yearLabel}, {departmentName}` per winner, grouping multiple winners tied at the same spot under that single position.
  - **Group items**: `{departmentName}` only, grouping multiple tied departments under that single position.
- `GET /events/:eventId/poster.png` & `GET /results/:revisionId/poster.png` — **Implemented** via [posterRenderer.ts](file:///home/akshayka/Documents/Gulrang/src/server/posterRenderer.ts) (Python Pillow compositor) printing directly onto `Result_Template.png` at native `2438x2975` resolution without storing generated posters on disk.

---

## 5. Security, Error Handling & Rate Limiting (`backend.md` §7.2, §15)

| Requirement | Status | Implementation Notes |
| --- | --- | --- |
| Standardized JSON error envelope (`code`, `message`, `details`, `requestId`) | **Implemented** | [errors.ts](file:///home/akshayka/Documents/Gulrang/src/server/errors.ts); preserves `4xx` Fastify/rate-limit codes (`429 RATE_LIMITED`, `400` malformed JSON, etc.) |
| Correlation `X-Request-Id` header echo | **Implemented** | [app.ts](file:///home/akshayka/Documents/Gulrang/src/server/app.ts) |
| Rate limiting (`180` req/min) & `2 MiB` body limit | **Implemented** | `@fastify/rate-limit` and `bodyLimit` in [app.ts](file:///home/akshayka/Documents/Gulrang/src/server/app.ts) |
| CORS allow-list (`ALLOWED_ORIGINS`, `APP_URL`, `localhost`, `*.vercel.app`) | **Implemented** | `isAllowedOrigin` in [config.ts](file:///home/akshayka/Documents/Gulrang/src/server/config.ts) |
| `Idempotency-Key` support | **Implemented** | `runWithIdempotency` in [festivalService.ts](file:///home/akshayka/Documents/Gulrang/src/server/store/festivalService.ts) (Supabase `idempotency_keys` + Preview cache) on publish, recall, restore, event/schedule imports, and penalties |
| Cursor pagination on list endpoints (§7.1) | **Partial** | `limit` supported on leaderboards, audit logs, and import jobs; cursor pagination on list endpoints (`students`, `events`, `schedule`, `announcements`) is not yet implemented |

---

## 6. Known Gaps Remaining Before Production
1. **Complete Supabase persistence in `festivalService.ts`**: Wire the remaining Preview-only methods in [festivalService.ts](file:///home/akshayka/Documents/Gulrang/src/server/store/festivalService.ts) (`importEvents`, entry read/update/delete, result draft/publish/recall/restore/correct transactions, penalty create/reverse, schedule CRUD/import, announcement CRUD/publish/archive, template register/update/activate) to Supabase PostgreSQL so admin mutations persist across restarts when `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set.
2. **PostgreSQL transactional RPCs**: Move `publishRevision` and `recallRevision` into explicit PostgreSQL transactions / RPC functions (`SELECT ... FOR UPDATE` row locks as specified in `backend.md` §10.1–10.2) rather than sequential PostgREST calls.
3. **Public student profile co-members in Supabase mode**: Populate `achievements[].members` in `getPublicStudentProfile` when `isSupabaseConfigured()` is `true`.
4. **Pagination**: Add `limit` + `cursor` pagination on directory/list endpoints (`GET /students`, `GET /admin/students`, `GET /events`, `GET /admin/audit-logs`).
5. **Frontend web client**: Build the React + Vite public site and admin dashboard (`apps/web`) against `/api/v1/openapi.json` if a browser UI is needed alongside the API.
