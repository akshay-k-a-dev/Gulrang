import crypto from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { getAuthMode } from './auth.ts';
import { isAllowedOrigin, isSupabaseConfigured } from './config.ts';
import { sendError } from './errors.ts';
import { registerApiRoutes } from './routes/apiRoutes.ts';

export async function buildFastifyApp() {
  const app = Fastify({
    logger: {
      level: 'info',
    },
    bodyLimit: 2 * 1024 * 1024, // 2 MiB max request size
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && incoming.length > 0 && incoming.length <= 128
        ? incoming
        : crypto.randomUUID();
    },
  });

  // Always echo correlation ID for distributed tracing / audit support
  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', String(request.id));
    return payload;
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (isAllowedOrigin(origin)) cb(null, true);
      else cb(new Error('Origin not allowed by CORS policy'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
  });

  await app.register(rateLimit, {
    max: 180,
    timeWindow: '1 minute',
  });

  app.setErrorHandler((error, request, reply) => {
    return sendError(reply, request, error);
  });

  // Pure backend root index
  app.get('/', async () => ({
    service: 'MAMO College Fine Arts Festival API',
    version: '1.0.0',
    status: 'running',
    mode: {
      storage: isSupabaseConfigured() ? 'supabase' : 'preview_memory',
      auth: getAuthMode(),
    },
    apiBase: '/api/v1',
    openapi: '/api/v1/openapi.json',
    endpoints: {
      health: 'GET /api/v1/health',
      ready: 'GET /api/v1/ready',
      meta: 'GET /api/v1/meta',
      departments: 'GET /api/v1/departments',
      students: 'GET /api/v1/students',
      events: 'GET /api/v1/events',
      departmentLeaderboard: 'GET /api/v1/leaderboards/departments',
      departmentLeaderboardCsv: 'GET /api/v1/leaderboards/departments/export.csv',
      individualLeaderboard: 'GET /api/v1/leaderboards/individuals?filter=overall|sargapradipa|kalapratibha|kalathilakam',
      individualLeaderboardCsv: 'GET /api/v1/leaderboards/individuals/export.csv?filter=overall',
      schedule: 'GET /api/v1/schedule',
      announcements: 'GET /api/v1/announcements',
      resultTemplate: 'GET /api/v1/result-template',
      realtimeStream: 'GET /api/v1/realtime/stream',
    },
  }));

  await app.register(registerApiRoutes, { prefix: '/api/v1' });

  app.setNotFoundHandler(async (request, reply) => {
    return reply.status(404).send({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found. Inspect GET /api/v1/openapi.json for available endpoints.',
        requestId: String(request.id),
      },
    });
  });

  return app;
}
