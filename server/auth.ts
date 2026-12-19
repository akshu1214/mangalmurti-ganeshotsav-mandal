import crypto from 'node:crypto';
import type { RolePermissions, UserRole } from '../src/types/mandal.ts';

export const SESSION_COOKIE_NAME = 'mandal_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

export type SessionSecretSource =
  | 'env-session-secret'
  | 'env-admin-passcode'
  | 'db-persisted-secret'
  | 'unconfigured';

export function getSessionSecretSource(persistentSecret?: string): SessionSecretSource {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return 'env-session-secret';
  }
  if (process.env.ADMIN_PASSCODE?.trim()) {
    return 'env-admin-passcode';
  }
  if (persistentSecret && persistentSecret.trim().length >= 32) {
    return 'db-persisted-secret';
  }
  return 'unconfigured';
}

function getSessionSecret(persistentSecret?: string): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  const passcode = process.env.ADMIN_PASSCODE?.trim();
  if (passcode) {
    return crypto
      .createHmac('sha256', 'mangalmurti-mandal-session-v1')
      .update(passcode)
      .digest('hex');
  }
  const persisted = persistentSecret?.trim();
  if (persisted && persisted.length >= 32) {
    return persisted;
  }
  throw new Error(
    'Session signing secret is not configured. Set SESSION_SECRET (min 16 random chars) in environment variables.',
  );
}

export function logSessionSecretStartupWarning(options: {
  hasPersistedSecret: boolean;
  storageMode: 'supabase' | 'ephemeral-tmp' | 'local-file';
}): void {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return;
  }
  if (configured && configured.length < 16) {
    console.warn(
      '[SECURITY] SESSION_SECRET is set but shorter than 16 characters and is being ignored. Set a random SESSION_SECRET of at least 16 characters.',
    );
  }
  if (isProd) {
    if (options.storageMode === 'ephemeral-tmp' && !process.env.ADMIN_PASSCODE?.trim()) {
      console.error(
        '[SECURITY] SESSION_SECRET is missing in production Vercel serverless mode without persistent storage. Set SESSION_SECRET (and SUPABASE_URL + SUPABASE_SECRET_KEY) in Vercel Environment Variables to keep user sessions stable across cold starts and instances.',
      );
    } else if (!process.env.ADMIN_PASSCODE?.trim()) {
      console.warn(
        '[SECURITY] SESSION_SECRET is not set in production. Falling back to a single persisted database-backed signing key. Set SESSION_SECRET (min 16 random chars) in Vercel Environment Variables for explicit key control and multi-instance consistency.',
      );
    } else {
      console.warn(
        '[SECURITY] SESSION_SECRET is not set in production; currently deriving session signing key from ADMIN_PASSCODE. Set a dedicated SESSION_SECRET in environment variables.',
      );
    }
  } else if (!options.hasPersistedSecret && !process.env.ADMIN_PASSCODE?.trim()) {
    console.info(
      '[AUTH] SESSION_SECRET is not set locally; a stable CSPRNG secret will be generated once and persisted in the local database (never rotated on restart).',
    );
  }
}

// Fast-path in-memory cache of revoked JTIs/tokens; authoritative cross-instance revocation is stored in DB.
const revokedTokens = new Set<string>();
const revokedJtis = new Set<string>();

export interface TokenPayload {
  userId: string;
  role: UserRole;
  exp: number;
  jti: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, original);
}

export function verifyPlainPasscodeTimingSafe(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export function signToken(
  userId: string,
  role: UserRole,
  persistentSecret?: string,
): string {
  const secret = getSessionSecret(persistentSecret);
  const payload: TokenPayload = {
    userId,
    role,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export interface VerifyTokenOptions {
  persistentSecret?: string;
  isJtiRevoked?: (jti: string) => boolean;
}

export function verifyToken(
  token: string,
  options: VerifyTokenOptions = {},
): TokenPayload | null {
  if (!token || revokedTokens.has(token)) {
    return null;
  }
  let secret: string;
  try {
    secret = getSessionSecret(options.persistentSecret);
  } catch {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encoded)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.userId || !parsed.role || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    if (parsed.jti && (revokedJtis.has(parsed.jti) || options.isJtiRevoked?.(parsed.jti))) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function decodeTokenForRevocation(
  token: string,
  persistentSecret?: string,
): { jti: string; exp: number } | null {
  const payload = verifyToken(token, { persistentSecret });
  if (!payload || !payload.jti) return null;
  return { jti: payload.jti, exp: payload.exp };
}

export function revokeToken(token: string, jti?: string): void {
  if (token) revokedTokens.add(token);
  if (jti) revokedJtis.add(jti);
}

export function parseSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const name = pair.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const rawValue = pair.slice(eqIdx + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export function buildSessionCookieHeader(
  token: string,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function buildClearSessionCookieHeader(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Partitioned; Path=/; Max-Age=0`;
}

export function getPermissionsForRole(role: UserRole | null): RolePermissions {
  if (role === 'Super Admin') {
    return {
      canManageMembers: true,
      canRecordDonation: true,
      canEditDonation: true,
      canDeleteDonation: true,
      canSubmitExpense: true,
      canApproveExpense: true,
      canDeleteExpense: true,
      canManageEvents: true,
      canManageInventory: true,
      canManageTasks: true,
      canManageVisitors: true,
      canManageGallery: true,
      canManageDocuments: true,
      canViewAuditLogs: true,
      canManageUsers: true,
      canManageSettings: true,
      canViewSensitivePII: true,
    };
  }

  // Visitors and non-admin roles are strictly view-only
  return {
    canManageMembers: false,
    canRecordDonation: false,
    canEditDonation: false,
    canDeleteDonation: false,
    canSubmitExpense: false,
    canApproveExpense: false,
    canDeleteExpense: false,
    canManageEvents: false,
    canManageInventory: false,
    canManageTasks: false,
    canManageVisitors: false,
    canManageGallery: false,
    canManageDocuments: false,
    canViewAuditLogs: false,
    canManageUsers: false,
    canManageSettings: false,
    canViewSensitivePII: false,
  };
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '••••••';
  return `•••••• ${digits.slice(-4)}`;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '••••@••••';
  return `${local.slice(0, 2)}•••@${domain}`;
}

export function maskAddress(address: string): string {
  const parts = address.split(',');
  return parts.length > 1 ? `Protected · ${parts[parts.length - 1].trim()}` : 'Protected address';
}

export function isSafeMediaUrl(url: string | undefined): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/src/assets/')) return true;
  if (
    /^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,[A-Za-z0-9+/=]+$/.test(trimmed)
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
