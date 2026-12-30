import { buildFastifyApp } from './src/server/app.ts';
import { env } from './src/server/config.ts';

async function start() {
  const app = await buildFastifyApp();
  await app.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`MAMO Fine Arts Fastify API listening on http://localhost:${env.port}`);
}

start().catch((err) => {
  console.error('Failed to start Fastify API server:', err);
  process.exit(1);
});
