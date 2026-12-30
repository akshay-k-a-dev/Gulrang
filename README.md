# MAMO College Fine Arts Festival — Backend API

Backend-only REST API service built with **Fastify**, **TypeScript**, **Zod**, and **Supabase** (PostgreSQL, Auth, Realtime, Storage). All frontend components have been stripped; this repository serves the `/api/v1` API and OpenAPI 3.1 contract (`GET /api/v1/openapi.json`).

## Architecture

- `server.ts` — Standalone Fastify HTTP server (port `3000`).
- `api/index.ts` — Stateless Vercel serverless adapter wrapping the Fastify app factory.
- `src/server/app.ts` — Fastify configuration (CORS, rate limiting, `x-request-id`, standardized error shape, root service index).
- `src/server/auth.ts` — Supabase JWT verification, RBAC capability matrix (`super_admin`, `admin`, `results_manager`, `schedule_manager`), and preview-mode first-run `scrypt` claim flow.
- `src/server/routes/apiRoutes.ts` — Complete `/api/v1` endpoint catalogue including `Idempotency-Key` support, CSV exports, and SSE `/realtime/stream`.
- `src/server/store/festivalService.ts` & `supabaseOps.ts` — Domain logic enforcing same-department group rules, duplicate student-per-event checks, result revision lifecycle, recalls/restorations, append-only penalties, and JSON imports.
- `src/shared/` — Centralized scoring rules, competition ranking (`1, 1, 3`), CSV formula-injection sanitizer, TypeScript domain types, and Zod schemas.
- `supabase/migrations/001_initial_schema.sql` — Complete PostgreSQL schema, enums, partial unique indexes, immutable triggers, scoring views, RLS policies, Realtime publication, and `result-templates` Storage bucket.
- `supabase/seed.sql` & `data/*.json` — Seed departments and sample event/schedule JSON import datasets.
- `tests/backend.test.ts` — Automated integration test suite.

## Setup

1. Copy `.env.example` to `.env` and fill in `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and optionally `DATABASE_URL` and `ALLOWED_ORIGINS`.
2. Apply `supabase/migrations/001_initial_schema.sql` and `supabase/seed.sql` to your Supabase PostgreSQL database.
3. Run locally:
   - `npm run dev` — Start Fastify API with `tsx`.
   - `npm run test` — Run the backend integration test suite.
   - `npm run build` — Type-check and bundle `dist/server.js`.
   - `npm start` — Run the compiled Fastify server.
