/**
 * OpenAPI 3.1 contract document for the MAMO College Fine Arts Festival Backend API.
 * Served directly at GET /api/v1/openapi.json
 */
export function buildOpenApiSpec() {
  return {
    openapi: '3.1.0',
    info: {
      title: 'MAMO College Fine Arts Festival Management API',
      version: '1.0.0',
      description:
        'Backend API built with Fastify, Zod, and Supabase PostgreSQL. Enforces derived scoring, multiple same-position winners, audited result revisions/recalls, append-only penalties, live schedule & announcements, JSON imports, formula-safe CSV exports, and RBAC.',
    },
    servers: [{ url: '/api/v1', description: 'API v1 base path' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Supabase Auth JWT access token (or preview-mode HMAC bearer token).',
        },
      },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          schema: { type: 'string' },
          description: 'Prevents duplicate mutations on retries for publish, recall, restore, import, and penalty routes.',
        },
      },
    },
    paths: {
      '/health': { get: { summary: 'Liveness check', tags: ['System'], responses: { '200': { description: 'OK' } } } },
      '/ready': { get: { summary: 'Database readiness check', tags: ['System'], responses: { '200': { description: 'Ready' } } } },
      '/meta': { get: { summary: 'Public festival metadata, scoring rules & filter keys', tags: ['System'], responses: { '200': { description: 'Metadata' } } } },
      '/realtime/stream': { get: { summary: 'Public-safe SSE realtime invalidation stream', tags: ['Realtime'], responses: { '200': { description: 'text/event-stream' } } } },
      '/departments': { get: { summary: 'List active departments', tags: ['Public'], responses: { '200': { description: 'Departments' } } } },
      '/students': { get: { summary: 'Search public active students', tags: ['Public'], responses: { '200': { description: 'Students' } } } },
      '/students/{id}': { get: { summary: 'Public student profile & published achievements', tags: ['Public'], responses: { '200': { description: 'Profile' } } } },
      '/events': { get: { summary: 'List active events with publication state', tags: ['Public'], responses: { '200': { description: 'Events' } } } },
      '/events/{id}': { get: { summary: 'Event detail with published result or neutral withdrawal notice', tags: ['Public'], responses: { '200': { description: 'Event detail' } } } },
      '/events/{eventId}/published-result': { get: { summary: 'Active published result payload for poster rendering', tags: ['Poster'], responses: { '200': { description: 'Poster data' } } } },
      '/events/{eventId}/poster.png': { get: { summary: 'Download rendered result PNG on official Result_Template.png', tags: ['Poster'], responses: { '200': { description: 'image/png' } } } },
      '/results/{revisionId}/poster-data': { get: { summary: 'Published revision poster payload', tags: ['Poster'], responses: { '200': { description: 'Poster data' } } } },
      '/results/{revisionId}/poster.png': { get: { summary: 'Download rendered revision result PNG on official Result_Template.png', tags: ['Poster'], responses: { '200': { description: 'image/png' } } } },
      '/result-template': { get: { summary: 'Active result poster template metadata & layout config', tags: ['Poster'], responses: { '200': { description: 'Template' } } } },
      '/result-template/image': { get: { summary: 'Active result poster template image asset', tags: ['Poster'], responses: { '200': { description: 'image/png' } } } },
      '/leaderboards/departments': { get: { summary: 'Derived department rankings (competition ranking 1,1,3)', tags: ['Leaderboards'], responses: { '200': { description: 'Rankings' } } } },
      '/leaderboards/departments/export.csv': { get: { summary: 'Formula-safe department leaderboard CSV', tags: ['Leaderboards'], responses: { '200': { description: 'text/csv' } } } },
      '/leaderboards/individuals': { get: { summary: 'Derived individual rankings (overall, sargapradipa, kalapratibha, kalathilakam)', tags: ['Leaderboards'], responses: { '200': { description: 'Rankings' } } } },
      '/leaderboards/individuals/export.csv': { get: { summary: 'Formula-safe individual leaderboard CSV', tags: ['Leaderboards'], responses: { '200': { description: 'text/csv' } } } },
      '/schedule': { get: { summary: 'Public live festival schedule', tags: ['Schedule'], responses: { '200': { description: 'Schedule' } } } },
      '/announcements': { get: { summary: 'Published non-expired announcements', tags: ['Announcements'], responses: { '200': { description: 'Announcements' } } } },
      '/admin/me': { get: { summary: 'Current authenticated admin profile & role', tags: ['Admin Auth'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Admin profile' } } } },
      '/admin/admins': {
        get: { summary: 'List admin accounts (super_admin)', tags: ['Admin Auth'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Admins' } } },
        post: { summary: 'Invite/create admin account (super_admin)', tags: ['Admin Auth'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/departments': {
        get: { summary: 'List all departments', tags: ['Admin Departments'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Departments' } } },
        post: { summary: 'Create department', tags: ['Admin Departments'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/departments/{id}/penalties': {
        get: { summary: 'List append-only penalty ledger', tags: ['Admin Penalties'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Penalties' } } },
        post: { summary: 'Record positive point deduction with mandatory remarks', tags: ['Admin Penalties'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/penalties/{penaltyId}/reverse': {
        post: { summary: 'Append single reversal record with correction reason', tags: ['Admin Penalties'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '201': { description: 'Reversed' } } },
      },
      '/admin/students': {
        get: { summary: 'Filter/search student profiles', tags: ['Admin Students'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Students' } } },
        post: { summary: 'Create reusable student profile with duplicate warning', tags: ['Admin Students'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/events': {
        get: { summary: 'List all events (onstage and offstage)', tags: ['Admin Events'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Events' } } },
        post: { summary: 'Create onstage or offstage event manually', tags: ['Admin Events'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/events/import/validate': {
        post: { summary: 'Dry-run validate events JSON payload', tags: ['Admin Events'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Validation report' } } },
      },
      '/admin/events/import': {
        post: { summary: 'Idempotently upsert validated events JSON', tags: ['Admin Events'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '201': { description: 'Import job' } } },
      },
      '/admin/events/{eventId}/entries': {
        get: { summary: 'List event contestant entries', tags: ['Admin Entries'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Entries' } } },
        post: { summary: 'Create individual or same-department group entry', tags: ['Admin Entries'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/events/{eventId}/results': {
        get: { summary: 'List result revisions for an event', tags: ['Admin Results'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Revisions' } } },
        post: { summary: 'Create draft result revision', tags: ['Admin Results'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      },
      '/admin/results/{revisionId}/publish': {
        post: { summary: 'Validate and publish revision atomically', tags: ['Admin Results'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '200': { description: 'Published' } } },
      },
      '/admin/results/{revisionId}/recall': {
        post: { summary: 'Recall entire published revision with mandatory justification', tags: ['Admin Results'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '200': { description: 'Recalled' } } },
      },
      '/admin/results/{revisionId}/winners/{winnerId}/recall': {
        post: { summary: 'Recall single winner entry without withdrawing revision', tags: ['Admin Results'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '200': { description: 'Recalled' } } },
      },
      '/admin/results/{revisionId}/winners/{winnerId}/restore': {
        post: { summary: 'Restore previously recalled winner entry', tags: ['Admin Results'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '200': { description: 'Restored' } } },
      },
      '/admin/results/{revisionId}/correct': {
        post: { summary: 'Create correction draft based on existing revision', tags: ['Admin Results'], security: [{ bearerAuth: [] }], responses: { '201': { description: 'Draft created' } } },
      },
      '/admin/schedule/import/validate': {
        post: { summary: 'Dry-run validate schedule JSON', tags: ['Admin Schedule'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Report' } } },
      },
      '/admin/schedule/import': {
        post: { summary: 'Idempotently upsert validated schedule JSON', tags: ['Admin Schedule'], security: [{ bearerAuth: [] }], parameters: [{ $ref: '#/components/parameters/IdempotencyKey' }], responses: { '201': { description: 'Imported' } } },
      },
      '/admin/result-templates/{id}': {
        patch: { summary: 'Update template layout configuration', tags: ['Admin Templates'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated' } } },
        delete: { summary: 'Delete inactive unused template', tags: ['Admin Templates'], security: [{ bearerAuth: [] }], responses: { '204': { description: 'Deleted' } } },
      },
      '/admin/audit-logs': { get: { summary: 'Search immutable audit log', tags: ['Admin Audit'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Logs' } } } },
      '/admin/import-jobs': { get: { summary: 'List JSON import job summaries', tags: ['Admin Imports'], security: [{ bearerAuth: [] }], responses: { '200': { description: 'Import jobs' } } } },
    },
  };
}
