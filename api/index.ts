import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildFastifyApp } from '../src/server/app.ts';

let appPromise: ReturnType<typeof buildFastifyApp> | null = null;

/**
 * Vercel serverless deployment adapter for Fastify (stateless between requests).
 */
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = buildFastifyApp().then(async (app) => {
      await app.ready();
      return app;
    });
  }
  const app = await appPromise;
  app.server.emit('request', req, res);
}
