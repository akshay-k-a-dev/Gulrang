import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import pg from 'pg';

dotenv.config();

const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
  supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  databaseUrl: (process.env.DATABASE_URL || '').trim(),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  adminPasscode: (process.env.ADMIN_PASSCODE || '').trim(),
  sessionSecret: (process.env.SESSION_SECRET || '').trim() || ephemeralSessionSecret,
  appUrl: (process.env.APP_URL || '').trim(),
};

export function isSupabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseServiceRoleKey);
}

export function isPostgresConfigured(): boolean {
  return Boolean(env.databaseUrl);
}

let cachedSupabaseAdmin: SupabaseClient | null = null;
let cachedPgPool: pg.Pool | null = null;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedSupabaseAdmin) {
    cachedSupabaseAdmin = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return cachedSupabaseAdmin;
}

export function getPgPool(): pg.Pool | null {
  if (!isPostgresConfigured()) return null;
  if (!cachedPgPool) {
    cachedPgPool = new pg.Pool({
      connectionString: env.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30000,
    });
  }
  return cachedPgPool;
}

export const DEFAULT_POSTER_TEMPLATE_URL = '/storage/result-templates/official/mamo-archival-2027.jpg';

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (env.allowedOrigins.includes(origin)) return true;
  if (env.appUrl && origin === env.appUrl) return true;
  try {
    const parsed = new URL(origin);
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname.endsWith('.run.app') ||
      parsed.hostname.endsWith('.vercel.app')
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
