import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AdminProfile, AdminRole } from '../shared/types.ts';
import { env, getSupabaseAdmin, isSupabaseConfigured } from './config.ts';
import { AppError } from './errors.ts';

export type Capability =
  | 'manage_admins'
  | 'manage_students_departments'
  | 'read_students_departments'
  | 'manage_events_entries'
  | 'read_events_entries'
  | 'manage_results'
  | 'manage_penalties'
  | 'manage_schedule'
  | 'manage_announcements'
  | 'manage_templates'
  | 'read_all_audit'
  | 'read_own_audit';

/**
 * Exact RBAC authorization matrix from backend.md Section 14.
 */
const ROLE_CAPABILITIES: Record<AdminRole, Capability[]> = {
  super_admin: [
    'manage_admins',
    'manage_students_departments',
    'read_students_departments',
    'manage_events_entries',
    'read_events_entries',
    'manage_results',
    'manage_penalties',
    'manage_schedule',
    'manage_announcements',
    'manage_templates',
    'read_all_audit',
    'read_own_audit',
  ],
  admin: [
    'manage_students_departments',
    'read_students_departments',
    'manage_events_entries',
    'read_events_entries',
    'manage_results',
    'manage_penalties',
    'manage_schedule',
    'manage_announcements',
    'manage_templates',
    'read_all_audit',
    'read_own_audit',
  ],
  results_manager: [
    'read_students_departments',
    'manage_events_entries',
    'read_events_entries',
    'manage_results',
    'manage_templates',
    'read_own_audit',
  ],
  schedule_manager: [
    'read_students_departments',
    'read_events_entries',
    'manage_schedule',
    'manage_announcements',
    'read_own_audit',
  ],
};

export function hasCapability(role: AdminRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role]?.includes(capability) ?? false;
}

// ---------------------------------------------------------------------------
// Preview-mode in-memory admin claim & HMAC Bearer token (zero plaintext files)
// ---------------------------------------------------------------------------

interface ClaimedAdminHash {
  userId: string;
  displayName: string;
  role: AdminRole;
  salt: string;
  hashHex: string;
}

let claimedAdmin: ClaimedAdminHash | null = null;
const PREVIEW_SUPER_ADMIN_ID = '00000000-0000-4000-8000-000000000001';

function hashPasscode(passcode: string, salt: string): string {
  return crypto.scryptSync(passcode, salt, 64).toString('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getAuthMode(): 'supabase' | 'preview_passcode' | 'preview_unclaimed' {
  if (isSupabaseConfigured()) return 'supabase';
  if (env.adminPasscode) return 'preview_passcode';
  if (claimedAdmin) return 'preview_passcode';
  return 'preview_unclaimed';
}

export function isPreviewClaimed(): boolean {
  return Boolean(env.adminPasscode || claimedAdmin);
}

export function claimPreviewAdmin(displayName: string, passcode: string): { token: string; profile: AdminProfile } {
  if (isSupabaseConfigured()) {
    throw new AppError(403, 'SETUP_DISABLED', 'First-run setup is disabled when Supabase Auth is configured.');
  }
  if (env.adminPasscode) {
    throw new AppError(403, 'SETUP_DISABLED', 'An administrator passcode is already configured via environment variable.');
  }
  if (claimedAdmin) {
    throw new AppError(409, 'ALREADY_CLAIMED', 'Administrator access has already been set up.');
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasscode(passcode, salt);
  claimedAdmin = {
    userId: PREVIEW_SUPER_ADMIN_ID,
    displayName,
    role: 'super_admin',
    salt,
    hashHex,
  };

  const now = new Date().toISOString();
  const profile: AdminProfile = {
    userId: PREVIEW_SUPER_ADMIN_ID,
    displayName,
    role: 'super_admin',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  return { token: signPreviewToken(profile), profile };
}

export function verifyPreviewLogin(passcode: string): { token: string; profile: AdminProfile } {
  if (isSupabaseConfigured()) {
    throw new AppError(403, 'AUTH_MODE_MISMATCH', 'Sign in with Supabase Auth.');
  }

  // Env ADMIN_PASSCODE always overrides claimed fallback hash
  if (env.adminPasscode) {
    const ok = safeEqualHex(
      crypto.createHash('sha256').update(passcode).digest('hex'),
      crypto.createHash('sha256').update(env.adminPasscode).digest('hex'),
    );
    if (!ok) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid administrator passcode.');
    }
    const now = new Date().toISOString();
    const profile: AdminProfile = {
      userId: PREVIEW_SUPER_ADMIN_ID,
      displayName: 'Festival Administrator',
      role: 'super_admin',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    return { token: signPreviewToken(profile), profile };
  }

  if (!claimedAdmin) {
    throw new AppError(403, 'ADMIN_NOT_CLAIMED', 'Complete first-run administrator setup first.');
  }

  const derived = hashPasscode(passcode, claimedAdmin.salt);
  if (!safeEqualHex(derived, claimedAdmin.hashHex)) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid administrator passcode.');
  }

  const now = new Date().toISOString();
  const profile: AdminProfile = {
    userId: claimedAdmin.userId,
    displayName: claimedAdmin.displayName,
    role: claimedAdmin.role,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  return { token: signPreviewToken(profile), profile };
}

interface PreviewTokenPayload {
  sub: string;
  name: string;
  role: AdminRole;
  exp: number;
}

function signPreviewToken(profile: AdminProfile): string {
  const payload: PreviewTokenPayload = {
    sub: profile.userId,
    name: profile.displayName,
    role: profile.role,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 8, // 8 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', env.sessionSecret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyPreviewToken(token: string): AdminProfile | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto.createHmac('sha256', env.sessionSecret).update(encoded).digest('base64url');
  if (!safeEqualHex(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PreviewTokenPayload;
    if (!payload.sub || !payload.role || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    const now = new Date().toISOString();
    return {
      userId: payload.sub,
      displayName: payload.name || 'Administrator',
      role: payload.role,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
  } catch {
    return null;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    admin?: AdminProfile;
  }
}

export async function authenticateAdmin(request: FastifyRequest): Promise<AdminProfile> {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication bearer token is required.');
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new AppError(401, 'UNAUTHENTICATED', 'Authentication bearer token is empty.');
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new AppError(500, 'AUTH_UNAVAILABLE', 'Supabase authentication client is unavailable.');
    }
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData?.user) {
      throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token.');
    }

    const { data: profileRow, error: profileErr } = await supabase
      .from('admin_profiles')
      .select('user_id, display_name, role, is_active, created_at, updated_at')
      .eq('user_id', userData.user.id)
      .maybeSingle();

    if (profileErr || !profileRow || !profileRow.is_active) {
      throw new AppError(403, 'FORBIDDEN', 'Account is not authorized as an active administrator.');
    }

    const profile: AdminProfile = {
      userId: profileRow.user_id,
      displayName: profileRow.display_name,
      email: userData.user.email,
      role: profileRow.role as AdminRole,
      isActive: profileRow.is_active,
      createdAt: profileRow.created_at,
      updatedAt: profileRow.updated_at,
    };
    request.admin = profile;
    return profile;
  }

  const profile = verifyPreviewToken(token);
  if (!profile) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired session token.');
  }
  request.admin = profile;
  return profile;
}

export function requireCapability(capability: Capability) {
  return async (request: FastifyRequest, _reply: FastifyReply) => {
    const admin = await authenticateAdmin(request);
    if (!hasCapability(admin.role, capability)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
    }
  };
}
