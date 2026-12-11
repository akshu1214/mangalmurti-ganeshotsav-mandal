import crypto from 'node:crypto';
import type { RolePermissions, UserRole } from '../src/types/mandal.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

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
    exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
    jti: crypto.randomUUID(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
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
    .createHmac('sha256', SESSION_SECRET)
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

export function getPermissionsForRole(role: UserRole | null): RolePermissions {
  switch (role) {
    case 'Super Admin':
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
    case 'Treasurer':
      return {
        canManageMembers: false,
        canRecordDonation: true,
        canEditDonation: true,
        canDeleteDonation: true,
        canSubmitExpense: true,
        canApproveExpense: true,
        canDeleteExpense: true,
        canManageEvents: false,
        canManageInventory: false,
        canManageTasks: true,
        canManageVisitors: false,
        canManageGallery: false,
        canManageDocuments: true,
        canViewAuditLogs: true,
        canManageUsers: false,
        canManageSettings: false,
        canViewSensitivePII: true,
      };
    case 'Secretary':
      return {
        canManageMembers: true,
        canRecordDonation: true,
        canEditDonation: false,
        canDeleteDonation: false,
        canSubmitExpense: true,
        canApproveExpense: false,
        canDeleteExpense: false,
        canManageEvents: true,
        canManageInventory: true,
        canManageTasks: true,
        canManageVisitors: true,
        canManageGallery: true,
        canManageDocuments: true,
        canViewAuditLogs: false,
        canManageUsers: false,
        canManageSettings: false,
        canViewSensitivePII: true,
      };
    case 'Committee Member':
      return {
        canManageMembers: false,
        canRecordDonation: true,
        canEditDonation: false,
        canDeleteDonation: false,
        canSubmitExpense: true,
        canApproveExpense: false,
        canDeleteExpense: false,
        canManageEvents: false,
        canManageInventory: true,
        canManageTasks: true,
        canManageVisitors: true,
        canManageGallery: true,
        canManageDocuments: false,
        canViewAuditLogs: false,
        canManageUsers: false,
        canManageSettings: false,
        canViewSensitivePII: true,
      };
    case 'Viewer':
    default:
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
