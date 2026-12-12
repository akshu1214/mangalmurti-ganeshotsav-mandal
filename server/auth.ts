import crypto from 'node:crypto';
import type { RolePermissions, UserRole } from '../src/types/mandal.ts';

export const SESSION_COOKIE_NAME = 'mandal_session';
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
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
  return FALLBACK_SESSION_SECRET;
}

const revokedTokens = new Set<string>();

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

export function signToken(userId: string, role: UserRole): string {
  const payload: TokenPayload = {
    userId,
    role,
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  if (!token || revokedTokens.has(token)) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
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
    return parsed;
  } catch {
    return null;
  }
}

export function revokeToken(token: string): void {
  revokedTokens.add(token);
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
