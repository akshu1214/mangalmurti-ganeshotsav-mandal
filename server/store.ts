import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AiConversation,
  AiMessage,
  AuditLog,
  AuthUser,
  CommitteeTask,
  Donation,
  Expense,
  FestivalEvent,
  FestivalYearConfig,
  GalleryItem,
  InventoryItem,
  MandalDocument,
  MandalSettings,
  Member,
  VisitorLog,
  Volunteer,
} from '../src/types/mandal.ts';
import type { StoredOtpChallenge } from './otp.ts';
import {
  flushSupabaseSync,
  getLastHydratedUpdatedAt,
  getLastSupabaseError,
  getLastWriteVerifiedAt,
  getSupabaseTableName,
  hasPendingSupabaseSync,
  initializeEmptySupabaseRow,
  isSupabaseConfigured,
  isSupabaseHydrated,
  markSupabaseHydrated,
  queueSupabaseSync,
  readDatabaseRowFromSupabase,
  type SupabaseWriteResult,
} from './supabaseStore.ts';

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface DeletionTombstoneLedger {
  /** Non-PII opaque record IDs (e.g. "don-1a2b3c4d") that were permanently deleted. */
  deletedRecordIds: string[];
  /** Non-PII one-way SHA-256 identity fingerprints to block resurrection from old backups/imports. */
  deletedRecordHashes: string[];
  /** ISO timestamp watermark of the last full business-data purge, if any. */
  lastFullPurgeAt?: string;
  /** Cumulative count of permanently deleted records captured in this ledger. */
  totalTombstonedCount: number;
}

export interface RevokedSessionTokenEntry {
  jti: string;
  exp: number;
}

export interface MandalDatabase {
  users: StoredUser[];
  otpChallenges?: StoredOtpChallenge[];
  settings: MandalSettings;
  festivalYears: FestivalYearConfig[];
  members: Member[];
  donations: Donation[];
  expenses: Expense[];
  events: FestivalEvent[];
  inventory: InventoryItem[];
  tasks: CommitteeTask[];
  visitors: VisitorLog[];
  volunteers: Volunteer[];
  gallery: GalleryItem[];
  documents: MandalDocument[];
  auditLogs: AuditLog[];
  aiConversations: AiConversation[];
  aiMessages: AiMessage[];
  historicalSeedMigrated?: boolean;
  deletionTombstones?: DeletionTombstoneLedger;
  /** Server-only persisted CSPRNG secret used ONLY when SESSION_SECRET and ADMIN_PASSCODE env vars are unset. Never exported to clients or backups. */
  authSessionSecret?: string;
  /** Server-only capped/auto-pruned list of revoked session JTIs (never stores raw tokens; never exported to clients or backups). */
  revokedSessionTokens?: RevokedSessionTokenEntry[];
}

const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = IS_VERCEL
  ? path.join(os.tmpdir(), 'mangalmurti-mandal-data')
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'mandal-db.json');

function createDefaultSettings(): MandalSettings {
  const nextYear = new Date().getFullYear() + 1;
  return {
    mandalName: 'Mangalmurti Ganeshotsav Mandal, Prakashnagar, Sangli',
    tagline: 'Prakashnagar, Sangli · Devotion, Heritage & Community Seva',
    registrationNumber: 'MH/SANGLI/PRK/04821',
    address: 'Prakashnagar, Sangli, Maharashtra 416416',
    contactPhone: '+91 98220 41184',
    contactEmail: 'office@mangalmurtimandal.org',
    festivalName: `Ganeshotsav ${nextYear}`,
    festivalStartDate: `${nextYear}-09-04`,
    festivalEndDate: `${nextYear}-09-14`,
    annualBudget: 0,
    upiId: 'mangalmurtisangli@sbi',
  };
}

/**
 * Creates a clean, empty database structure with ZERO demo or historical sample records.
 * Deleted records can never be resurrected from seed code on cold starts, restarts, or redeployments.
 */
export function createEmptyDatabase(): MandalDatabase {
  const currentYear = new Date().getFullYear();
  return {
    users: [],
    otpChallenges: [],
    festivalYears: [
      {
        year: currentYear,
        openingBalance: 0,
        useAutoCarryForward: true,
        notes: `Ganeshotsav ${currentYear} financial year`,
        createdAt: new Date().toISOString(),
      },
    ],
    settings: createDefaultSettings(),
    members: [],
    donations: [],
    expenses: [],
    events: [],
    inventory: [],
    tasks: [],
    visitors: [],
    volunteers: [],
    gallery: [],
    documents: [],
    auditLogs: [],
    aiConversations: [],
    aiMessages: [],
    historicalSeedMigrated: true,
    deletionTombstones: {
      deletedRecordIds: [],
      deletedRecordHashes: [],
      totalTombstonedCount: 0,
    },
  };
}

let cachedDb: MandalDatabase | null = null;
let lastDiskMtimeMs = 0;
let lastDiskSize = -1;
let localWriteVerifiedAt: string | null = null;

// In-process async mutex so overlapping mutations NEVER read the same stale snapshot and overwrite each other
let mutationLockChain: Promise<void> = Promise.resolve();

export async function withDatabaseMutationLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = mutationLockChain;
  let release!: () => void;
  mutationLockChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * Safely normalizes schema shape on loaded databases without EVER inserting demo records,
 * historical years (2022–2025), or phantom opening balances.
 */
function ensureDatabaseShape(db: MandalDatabase): boolean {
  let dirty = false;

  if (!db.settings || typeof db.settings !== 'object') {
    db.settings = createDefaultSettings();
    dirty = true;
  }

  if (!Array.isArray(db.users)) {
    db.users = [];
    dirty = true;
  }
  if (!Array.isArray(db.members)) {
    db.members = [];
    dirty = true;
  }
  if (!Array.isArray(db.donations)) {
    db.donations = [];
    dirty = true;
  }
  if (!Array.isArray(db.expenses)) {
    db.expenses = [];
    dirty = true;
  }
  if (!Array.isArray(db.events)) {
    db.events = [];
    dirty = true;
  }
  if (!Array.isArray(db.inventory)) {
    db.inventory = [];
    dirty = true;
  }
  if (!Array.isArray(db.tasks)) {
    db.tasks = [];
    dirty = true;
  }
  if (!Array.isArray(db.visitors)) {
    db.visitors = [];
    dirty = true;
  }
  if (!Array.isArray(db.volunteers)) {
    db.volunteers = [];
    dirty = true;
  }
  if (!Array.isArray(db.gallery)) {
    db.gallery = [];
    dirty = true;
  }
  if (!Array.isArray(db.documents)) {
    db.documents = [];
    dirty = true;
  }
  if (!Array.isArray(db.auditLogs)) {
    db.auditLogs = [];
    dirty = true;
  }
  if (!Array.isArray(db.aiConversations)) {
    db.aiConversations = [];
    dirty = true;
  }
  if (!Array.isArray(db.aiMessages)) {
    db.aiMessages = [];
    dirty = true;
  }

  const currentYear = new Date().getFullYear();
  if (!Array.isArray(db.festivalYears) || db.festivalYears.length === 0) {
    db.festivalYears = [
      {
        year: currentYear,
        openingBalance: 0,
        useAutoCarryForward: true,
        notes: `Ganeshotsav ${currentYear} financial year`,
        createdAt: new Date().toISOString(),
      },
    ];
    dirty = true;
  }

  for (const d of db.donations) {
    if (!d.festivalYear || !Number.isFinite(d.festivalYear)) {
      d.festivalYear = Number(d.date?.slice(0, 4)) || currentYear;
      dirty = true;
    }
  }

  for (const e of db.expenses) {
    if (!e.festivalYear || !Number.isFinite(e.festivalYear)) {
      e.festivalYear = Number(e.date?.slice(0, 4)) || currentYear;
      dirty = true;
    }
  }

  if (!db.historicalSeedMigrated) {
    db.historicalSeedMigrated = true;
    dirty = true;
  }

  if (!db.deletionTombstones || typeof db.deletionTombstones !== 'object') {
    db.deletionTombstones = {
      deletedRecordIds: [],
      deletedRecordHashes: [],
      totalTombstonedCount: 0,
    };
    dirty = true;
  } else {
    if (!Array.isArray(db.deletionTombstones.deletedRecordIds)) {
      db.deletionTombstones.deletedRecordIds = [];
      dirty = true;
    }
    if (!Array.isArray(db.deletionTombstones.deletedRecordHashes)) {
      db.deletionTombstones.deletedRecordHashes = [];
      dirty = true;
    }
    if (
      typeof db.deletionTombstones.totalTombstonedCount !== 'number' ||
      !Number.isFinite(db.deletionTombstones.totalTombstonedCount)
    ) {
      db.deletionTombstones.totalTombstonedCount = db.deletionTombstones.deletedRecordIds.length;
      dirty = true;
    }
  }

  if (Array.isArray(db.revokedSessionTokens)) {
    const now = Date.now();
    const pruned = db.revokedSessionTokens.filter(
      (entry) =>
        entry &&
        typeof entry.jti === 'string' &&
        entry.jti.length > 0 &&
        typeof entry.exp === 'number' &&
        entry.exp >= now,
    );
    if (pruned.length !== db.revokedSessionTokens.length) {
      db.revokedSessionTokens = pruned.slice(-MAX_REVOKED_SESSION_TOKENS);
      dirty = true;
    }
  }

  // Ensure every year that actually has user-created donations/expenses is present in festivalYears
  const knownYears = new Set(db.festivalYears.map((y) => y.year));
  for (const d of db.donations) {
    if (!knownYears.has(d.festivalYear)) {
      db.festivalYears.push({
        year: d.festivalYear,
        useAutoCarryForward: true,
        createdAt: new Date().toISOString(),
      });
      knownYears.add(d.festivalYear);
      dirty = true;
    }
  }
  for (const e of db.expenses) {
    if (!knownYears.has(e.festivalYear)) {
      db.festivalYears.push({
        year: e.festivalYear,
        useAutoCarryForward: true,
        createdAt: new Date().toISOString(),
      });
      knownYears.add(e.festivalYear);
      dirty = true;
    }
  }
  if (!knownYears.has(currentYear)) {
    db.festivalYears.push({
      year: currentYear,
      openingBalance: 0,
      useAutoCarryForward: true,
      notes: `Ganeshotsav ${currentYear} financial year`,
      createdAt: new Date().toISOString(),
    });
    knownYears.add(currentYear);
    dirty = true;
  }
  db.festivalYears.sort((a, b) => a.year - b.year);

  return dirty;
}

function recordDiskStat(): void {
  try {
    const stat = fs.statSync(DB_FILE);
    lastDiskMtimeMs = stat.mtimeMs;
    lastDiskSize = stat.size;
  } catch {
    lastDiskMtimeMs = 0;
    lastDiskSize = -1;
  }
}

function diskFileChanged(): boolean {
  try {
    if (!fs.existsSync(DB_FILE)) return lastDiskSize !== -1;
    const stat = fs.statSync(DB_FILE);
    return stat.mtimeMs !== lastDiskMtimeMs || stat.size !== lastDiskSize;
  } catch {
    return false;
  }
}

function readLocalDatabaseFile(): MandalDatabase | null {
  try {
    if (!fs.existsSync(DB_FILE)) return null;
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as MandalDatabase;
    if (parsed && Array.isArray(parsed.members) && Array.isArray(parsed.donations)) {
      recordDiskStat();
      return parsed;
    }
  } catch (error) {
    console.error('Failed to read local database file:', error);
  }
  return null;
}

function writeLocalDatabaseFile(db: MandalDatabase): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const serialized = JSON.stringify(db, null, 2);
    const tempPath = `${DB_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    const fd = fs.openSync(tempPath, 'w', 0o600);
    try {
      fs.writeFileSync(fd, serialized, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempPath, DB_FILE);
    recordDiskStat();
    localWriteVerifiedAt = new Date().toISOString();
  } catch (err) {
    if (!IS_VERCEL) {
      throw err;
    }
    // On serverless containers, /tmp cache failure is non-fatal when Supabase is primary storage
    console.warn(
      'Non-fatal serverless tmp cache write skipped:',
      err instanceof Error ? err.message : 'Unknown error',
    );
  }
}

export function invalidateDatabaseCache(): void {
  cachedDb = null;
  lastDiskMtimeMs = 0;
  lastDiskSize = -1;
}

export function loadDatabase(): MandalDatabase {
  // In local-file mode, detect external edits or restarts on disk instead of serving stale memory
  if (cachedDb && !isSupabaseConfigured() && diskFileChanged()) {
    const fresh = readLocalDatabaseFile();
    if (fresh) {
      ensureDatabaseShape(fresh);
      cachedDb = fresh;
      return cachedDb;
    }
  }

  if (cachedDb) {
    // Pure read: never trigger writes inside loadDatabase()
    return cachedDb;
  }

  // When Supabase is configured, NEVER invent/push local data if Supabase has not been hydrated yet.
  if (isSupabaseConfigured() && !isSupabaseHydrated()) {
    throw new Error(
      getLastSupabaseError() ||
        'Primary Supabase database is currently unreachable. Please retry in a moment.',
    );
  }

  const localDb = readLocalDatabaseFile();
  if (localDb) {
    const normalized = ensureDatabaseShape(localDb);
    cachedDb = localDb;
    if (normalized && !isSupabaseConfigured()) {
      writeLocalDatabaseFile(cachedDb);
    }
    return cachedDb;
  }

  // First-time local file initialization (when Supabase is NOT configured): start completely empty.
  cachedDb = createEmptyDatabase();
  writeLocalDatabaseFile(cachedDb);
  return cachedDb;
}

/**
 * Startup storage initialization:
 * - When Supabase IS configured, ALWAYS read from Supabase FIRST and NEVER push local/seed data
 *   over an existing Supabase row.
 * - When Supabase is NOT configured, load local data/mandal-db.json (or initialize an empty database).
 */
export async function initDatabaseStorage(): Promise<void> {
  if (!isSupabaseConfigured()) {
    const existing = readLocalDatabaseFile();
    if (existing) {
      const normalized = ensureDatabaseShape(existing);
      cachedDb = existing;
      if (normalized) {
        writeLocalDatabaseFile(cachedDb);
      }
      return;
    }
    cachedDb = createEmptyDatabase();
    writeLocalDatabaseFile(cachedDb);
    return;
  }

  const readRes = await readDatabaseRowFromSupabase();
  if (readRes.status === 'hydrated') {
    const normalized = ensureDatabaseShape(readRes.db);
    cachedDb = readRes.db;
    markSupabaseHydrated(true, readRes.updatedAt);
    writeLocalDatabaseFile(cachedDb);
    if (normalized) {
      queueSupabaseSync(cachedDb);
      await flushSupabaseSync();
      writeLocalDatabaseFile(cachedDb);
    }
    console.log('Hydrated Mandal database from Supabase.');
    return;
  }

  if (readRes.status === 'empty') {
    // First-time empty Supabase table: insert an empty database with ON CONFLICT DO NOTHING
    const emptyDb = createEmptyDatabase();
    const initRes = await initializeEmptySupabaseRow(emptyDb);
    if (!initRes.ok) {
      markSupabaseHydrated(false);
      cachedDb = null;
      return;
    }
    // Re-read in case another concurrent instance initialized the row at the exact same time
    const verifyRes = await readDatabaseRowFromSupabase();
    if (verifyRes.status === 'hydrated') {
      ensureDatabaseShape(verifyRes.db);
      cachedDb = verifyRes.db;
      markSupabaseHydrated(true, verifyRes.updatedAt);
      writeLocalDatabaseFile(cachedDb);
      console.log('Initialized empty Supabase table cleanly (no demo seed data).');
      return;
    }
    cachedDb = emptyDb;
    markSupabaseHydrated(true, initRes.updatedAt ?? null);
    writeLocalDatabaseFile(cachedDb);
    return;
  }

  // Supabase returned an error: DO NOT fall back to seed data and DO NOT write to Supabase!
  markSupabaseHydrated(false);
  cachedDb = null;
  console.error(
    'Supabase startup read failed; refusing to initialize fallback data to protect remote database:',
    readRes.status === 'error' ? readRes.error : 'Unknown state',
  );
}

/**
 * Synchronizes in-memory state with the latest committed Supabase row before handling API requests.
 * Guarantees multi-instance consistency and ensures deleted records stay gone across all instances.
 */
export async function syncDatabaseBeforeRequest(isMutation = false): Promise<void> {
  if (!isSupabaseConfigured()) return;

  // Flush any pending local write before reading remote state
  if (hasPendingSupabaseSync()) {
    await flushDatabaseStorage();
  }

  const readRes = await readDatabaseRowFromSupabase();
  if (readRes.status === 'hydrated') {
    const normalized = ensureDatabaseShape(readRes.db);
    cachedDb = readRes.db;
    markSupabaseHydrated(true, readRes.updatedAt);
    writeLocalDatabaseFile(cachedDb);
    if (normalized) {
      queueSupabaseSync(cachedDb);
      await flushSupabaseSync();
      writeLocalDatabaseFile(cachedDb);
    }
    return;
  }

  if (readRes.status === 'empty') {
    const emptyDb = createEmptyDatabase();
    const initRes = await initializeEmptySupabaseRow(emptyDb);
    if (!initRes.ok) {
      markSupabaseHydrated(false);
      cachedDb = null;
      throw new Error(initRes.error || 'Failed to initialize empty Supabase database row.');
    }
    const verifyRes = await readDatabaseRowFromSupabase();
    if (verifyRes.status === 'hydrated') {
      ensureDatabaseShape(verifyRes.db);
      cachedDb = verifyRes.db;
      markSupabaseHydrated(true, verifyRes.updatedAt);
      writeLocalDatabaseFile(cachedDb);
      return;
    }
    cachedDb = emptyDb;
    markSupabaseHydrated(true, initRes.updatedAt ?? null);
    writeLocalDatabaseFile(cachedDb);
    return;
  }

  // Supabase read failed: block mutations (and unhydrated reads) so stale/empty memory NEVER overwrites Supabase
  if (isMutation || !cachedDb || !isSupabaseHydrated()) {
    markSupabaseHydrated(false);
    cachedDb = null;
    throw new Error(
      readRes.status === 'error'
        ? readRes.error
        : 'Unable to reach Supabase database. Please verify connection and try again.',
    );
  }
}

/**
 * Re-loads the absolute latest committed DB state right before applying a mutation after an async
 * operation (e.g., Gemini streaming, file extraction, SMTP/SMS OTP sending) so concurrent deletes
 * are never overwritten by a stale snapshot held across an await boundary.
 */
export async function reloadFreshDatabaseForMutation(): Promise<MandalDatabase> {
  if (isSupabaseConfigured()) {
    await syncDatabaseBeforeRequest(true);
    return loadDatabase();
  }
  const fresh = readLocalDatabaseFile();
  if (fresh) {
    ensureDatabaseShape(fresh);
    cachedDb = fresh;
    return cachedDb;
  }
  return loadDatabase();
}

export function hasPendingDatabaseWrites(): boolean {
  return hasPendingSupabaseSync();
}

export async function flushDatabaseStorage(): Promise<SupabaseWriteResult[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }
  const results = await flushSupabaseSync();
  const last = results[results.length - 1];
  // Mirror ONLY the exact payload confirmed & returned by Supabase into local cache
  if (last?.committedPayload) {
    cachedDb = last.committedPayload;
    writeLocalDatabaseFile(last.committedPayload);
  }
  return results;
}

export function saveDatabase(db: MandalDatabase): void {
  if (isSupabaseConfigured() && !isSupabaseHydrated()) {
    throw new Error(
      'Cannot save changes because Supabase has not been hydrated. Please refresh and try again.',
    );
  }
  cachedDb = db;
  if (isSupabaseConfigured()) {
    // Only persist local cache AFTER Supabase confirms the write succeeded inside flushDatabaseStorage()
    queueSupabaseSync(db);
  } else {
    writeLocalDatabaseFile(db);
  }
}

export type RecordCollectionKey =
  | 'donations'
  | 'expenses'
  | 'members'
  | 'events'
  | 'inventory'
  | 'tasks'
  | 'visitors'
  | 'volunteers'
  | 'gallery'
  | 'documents';

const MAX_TOMBSTONE_IDS = 5000;
const MAX_TOMBSTONE_HASHES = 5000;

export interface TombstoneRecordDescriptor {
  id?: string;
  module:
    | 'donation'
    | 'expense'
    | 'member'
    | 'event'
    | 'inventory'
    | 'task'
    | 'visitor'
    | 'volunteer'
    | 'gallery'
    | 'document';
  festivalYear?: number;
  title?: string;
  personOrVendor?: string;
  amount?: number;
  date?: string;
  referenceNo?: string;
}

function normalizeToken(value?: string | number | null): string {
  if (value === undefined || value === null) return '';
  return String(value)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes a one-way, non-PII SHA-256 identity fingerprint (32 hex chars / 128-bit)
 * so permanently deleted records can be recognized and blocked if an old backup or
 * spreadsheet/PDF is later re-imported — without storing any names, phones, or payloads.
 */
export function computeRecordFingerprint(item: TombstoneRecordDescriptor): string {
  const year = item.festivalYear || Number(item.date?.slice(0, 4)) || 0;
  const amount = Number.isFinite(item.amount) ? Math.round(Number(item.amount)) : 0;
  const primaryLabel = normalizeToken(item.title || item.personOrVendor);
  const secondaryLabel = normalizeToken(item.personOrVendor || '');
  const ref = normalizeToken(item.referenceNo);
  const date = normalizeToken(item.date);

  const canonical = [
    item.module,
    year,
    primaryLabel,
    item.module === 'donation' || item.module === 'expense' ? secondaryLabel : '',
    amount,
    date,
    ref,
  ].join('|');

  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 32);
}

function ensureTombstoneLedger(db: MandalDatabase): DeletionTombstoneLedger {
  if (!db.deletionTombstones || typeof db.deletionTombstones !== 'object') {
    db.deletionTombstones = {
      deletedRecordIds: [],
      deletedRecordHashes: [],
      totalTombstonedCount: 0,
    };
  }
  if (!Array.isArray(db.deletionTombstones.deletedRecordIds)) {
    db.deletionTombstones.deletedRecordIds = [];
  }
  if (!Array.isArray(db.deletionTombstones.deletedRecordHashes)) {
    db.deletionTombstones.deletedRecordHashes = [];
  }
  if (typeof db.deletionTombstones.totalTombstonedCount !== 'number') {
    db.deletionTombstones.totalTombstonedCount = db.deletionTombstones.deletedRecordIds.length;
  }
  return db.deletionTombstones;
}

/**
 * Records non-PII opaque IDs and one-way SHA-256 fingerprints of permanently deleted records.
 * Strictly capped to prevent unbounded DB growth over 10+ years while blocking resurrection.
 */
export function recordDeletionTombstones(
  db: MandalDatabase,
  items: TombstoneRecordDescriptor[],
): void {
  if (!items || items.length === 0) return;
  const ledger = ensureTombstoneLedger(db);
  const idSet = new Set(ledger.deletedRecordIds);
  const hashSet = new Set(ledger.deletedRecordHashes);

  for (const item of items) {
    if (item.id && !idSet.has(item.id)) {
      ledger.deletedRecordIds.push(item.id);
      idSet.add(item.id);
    }
    const fp = computeRecordFingerprint(item);
    if (fp && !hashSet.has(fp)) {
      ledger.deletedRecordHashes.push(fp);
      hashSet.add(fp);
    }
    ledger.totalTombstonedCount += 1;
  }

  if (ledger.deletedRecordIds.length > MAX_TOMBSTONE_IDS) {
    ledger.deletedRecordIds = ledger.deletedRecordIds.slice(-MAX_TOMBSTONE_IDS);
  }
  if (ledger.deletedRecordHashes.length > MAX_TOMBSTONE_HASHES) {
    ledger.deletedRecordHashes = ledger.deletedRecordHashes.slice(-MAX_TOMBSTONE_HASHES);
  }
}

/**
 * Checks whether a candidate record from a bulk file import or backup restoration matches
 * a permanently deleted record (by opaque ID or one-way SHA-256 identity fingerprint).
 */
export function isSuppressedByTombstone(
  db: MandalDatabase,
  item: TombstoneRecordDescriptor,
): boolean {
  const ledger = db.deletionTombstones;
  if (!ledger) return false;
  if (item.id && Array.isArray(ledger.deletedRecordIds) && ledger.deletedRecordIds.includes(item.id)) {
    return true;
  }
  if (Array.isArray(ledger.deletedRecordHashes) && ledger.deletedRecordHashes.length > 0) {
    const fp = computeRecordFingerprint(item);
    if (ledger.deletedRecordHashes.includes(fp)) {
      return true;
    }
  }
  return false;
}

export function getDeletionPolicyDiagnostics(db: MandalDatabase): {
  tombstoneLedgerEnabled: boolean;
  tombstonedIdCount: number;
  tombstonedHashCount: number;
  totalTombstonedCount: number;
  lastFullPurgeAt: string | null;
  freshReadAfterWriteEnabled: boolean;
  zeroSeedRestoration: boolean;
} {
  const ledger = db.deletionTombstones;
  return {
    tombstoneLedgerEnabled: true,
    tombstonedIdCount: ledger?.deletedRecordIds?.length ?? 0,
    tombstonedHashCount: ledger?.deletedRecordHashes?.length ?? 0,
    totalTombstonedCount: ledger?.totalTombstonedCount ?? 0,
    lastFullPurgeAt: ledger?.lastFullPurgeAt ?? null,
    freshReadAfterWriteEnabled: true,
    zeroSeedRestoration: true,
  };
}

/**
 * Verifies against the actual persisted database (fresh Supabase read-after-write OR fresh disk read)
 * that deleted record IDs no longer exist anywhere in the target collection.
 */
export async function verifyRecordsDeleted(
  checks: Partial<Record<RecordCollectionKey, string[]>>,
): Promise<{ ok: boolean; remaining: string[] }> {
  let persistedDb: MandalDatabase | null = null;

  if (isSupabaseConfigured()) {
    if (hasPendingSupabaseSync()) {
      await flushDatabaseStorage();
    }
    const readRes = await readDatabaseRowFromSupabase();
    if (readRes.status !== 'hydrated') {
      throw new Error(
        readRes.status === 'error'
          ? readRes.error
          : 'Unable to verify permanent deletion in Supabase database.',
      );
    }
    persistedDb = readRes.db;
  } else {
    persistedDb = readLocalDatabaseFile();
    if (!persistedDb) {
      throw new Error('Unable to read database file to verify permanent deletion.');
    }
  }

  const remaining: string[] = [];
  for (const [collectionKey, ids] of Object.entries(checks) as Array<
    [RecordCollectionKey, string[] | undefined]
  >) {
    if (!ids || ids.length === 0) continue;
    const rows = persistedDb[collectionKey];
    if (!Array.isArray(rows)) continue;
    const existingIds = new Set(rows.map((r) => r.id));
    for (const id of ids) {
      if (existingIds.has(id)) {
        remaining.push(`${collectionKey}:${id}`);
      }
    }
  }

  return { ok: remaining.length === 0, remaining };
}

/**
 * Verifies all business tables are genuinely empty in persisted storage after a full purge
 * using a fresh read-after-write from Supabase (or disk in local-file mode).
 */
export async function verifyAllBusinessDataPurged(): Promise<{
  ok: boolean;
  nonEmptyCounts: Record<string, number>;
}> {
  let persistedDb: MandalDatabase | null = null;

  if (isSupabaseConfigured()) {
    if (hasPendingSupabaseSync()) {
      await flushDatabaseStorage();
    }
    const readRes = await readDatabaseRowFromSupabase();
    if (readRes.status !== 'hydrated') {
      throw new Error(
        readRes.status === 'error'
          ? readRes.error
          : 'Unable to verify full purge in Supabase database.',
      );
    }
    persistedDb = readRes.db;
  } else {
    persistedDb = readLocalDatabaseFile();
    if (!persistedDb) {
      throw new Error('Unable to read database file to verify full purge.');
    }
  }

  const keys: RecordCollectionKey[] = [
    'donations',
    'expenses',
    'members',
    'gallery',
    'documents',
    'events',
    'inventory',
    'tasks',
    'visitors',
    'volunteers',
  ];
  const nonEmptyCounts: Record<string, number> = {};
  for (const key of keys) {
    const len = Array.isArray(persistedDb[key]) ? persistedDb[key].length : 0;
    if (len > 0) nonEmptyCounts[key] = len;
  }
  return { ok: Object.keys(nonEmptyCounts).length === 0, nonEmptyCounts };
}

/**
 * Removes dangling child/cross-module references and stale AI pending plans/cards after
 * records are permanently deleted so deleted records can never be re-referenced or re-imported.
 */
export function cleanupDeletedRecordReferences(
  db: MandalDatabase,
  deletedIds: string[],
  deletedMemberIds: string[] = [],
): void {
  const idSet = new Set(deletedIds.filter(Boolean));
  const memberIdSet = new Set(deletedMemberIds.filter(Boolean));

  if (memberIdSet.size > 0) {
    for (const d of db.donations) {
      if (d.memberId && memberIdSet.has(d.memberId)) {
        d.memberId = undefined;
      }
    }
    for (const t of db.tasks) {
      if (Array.isArray(t.assigneeIds) && t.assigneeIds.length > 0) {
        t.assigneeIds = t.assigneeIds.filter((aid) => !memberIdSet.has(aid));
      }
    }
  }

  if (idSet.size > 0 && Array.isArray(db.aiMessages)) {
    for (const msg of db.aiMessages) {
      if (Array.isArray(msg.actionPlans)) {
        for (const plan of msg.actionPlans) {
          if (plan.status === 'pending' && Array.isArray(plan.targetIds)) {
            const before = plan.targetIds.length;
            plan.targetIds = plan.targetIds.filter((tid) => !idSet.has(tid));
            plan.targets = plan.targets.filter((t) => !t.id || !idSet.has(t.id));
            if (plan.perRecordUpdates) {
              plan.perRecordUpdates = plan.perRecordUpdates.filter((u) => !idSet.has(u.id));
            }
            plan.affectedCount = plan.targetIds.length || plan.targets.length;
            if (before > 0 && plan.targetIds.length === 0 && plan.operation !== 'create') {
              plan.status = 'failed';
              plan.executionSummary = 'Target record(s) were already permanently deleted.';
            }
          }
        }
      }
      if (msg.selectionPrompt && Array.isArray(msg.selectionPrompt.options)) {
        msg.selectionPrompt.options = msg.selectionPrompt.options.filter(
          (opt) => !idSet.has(opt.id),
        );
        msg.selectionPrompt.totalMatched = msg.selectionPrompt.options.length;
        if (msg.selectionPrompt.options.length === 0) {
          msg.selectionPrompt = undefined;
        }
      }
    }
  }
}

/**
 * Permanently deletes all Mandal business records (donations, expenses, members, gallery,
 * documents, historical years, and legacy arrays) while strictly preserving user accounts,
 * authentication settings, Mandal settings, and database schema.
 * Also sanitizes stale pending AI action plans / extracted cards referencing deleted records.
 */
export function purgeAllBusinessData(db: MandalDatabase): {
  donations: number;
  expenses: number;
  members: number;
  gallery: number;
  documents: number;
  events: number;
  inventory: number;
  tasks: number;
  visitors: number;
  volunteers: number;
  festivalYearsCleared: number;
} {
  const counts = {
    donations: db.donations.length,
    expenses: db.expenses.length,
    members: db.members.length,
    gallery: db.gallery.length,
    documents: db.documents.length,
    events: db.events.length,
    inventory: db.inventory.length,
    tasks: db.tasks.length,
    visitors: db.visitors.length,
    volunteers: db.volunteers.length,
    festivalYearsCleared: db.festivalYears.length,
  };

  // Capture non-PII deletion tombstones BEFORE wiping collections so old backups/imports
  // can never resurrect permanently purged records (ledger itself is strictly preserved).
  const tombstones: TombstoneRecordDescriptor[] = [
    ...db.donations.map((d) => ({
      id: d.id,
      module: 'donation' as const,
      festivalYear: d.festivalYear,
      title: d.donorName,
      personOrVendor: d.donorName,
      amount: d.amount,
      date: d.date,
      referenceNo: d.receiptNo,
    })),
    ...db.expenses.map((e) => ({
      id: e.id,
      module: 'expense' as const,
      festivalYear: e.festivalYear,
      title: e.title,
      personOrVendor: e.vendorName,
      amount: e.amount,
      date: e.date,
    })),
    ...db.members.map((m) => ({
      id: m.id,
      module: 'member' as const,
      title: m.name,
      personOrVendor: m.name,
      date: m.joiningDate,
      referenceNo: m.memberCode,
    })),
    ...db.events.map((ev) => ({
      id: ev.id,
      module: 'event' as const,
      title: ev.name,
      date: ev.date,
    })),
    ...db.inventory.map((it) => ({
      id: it.id,
      module: 'inventory' as const,
      title: it.name,
      date: it.purchaseDate,
    })),
    ...db.tasks.map((t) => ({
      id: t.id,
      module: 'task' as const,
      title: t.title,
      date: t.deadline,
    })),
    ...db.visitors.map((v) => ({
      id: v.id,
      module: 'visitor' as const,
      title: v.date,
      amount: v.dailyCount,
      date: v.date,
    })),
    ...db.volunteers.map((vol) => ({
      id: vol.id,
      module: 'volunteer' as const,
      title: vol.name,
      personOrVendor: vol.name,
    })),
    ...db.gallery.map((g) => ({
      id: g.id,
      module: 'gallery' as const,
      festivalYear: g.year,
      title: g.title,
      date: g.uploadedAt ? g.uploadedAt.slice(0, 10) : undefined,
    })),
    ...db.documents.map((doc) => ({
      id: doc.id,
      module: 'document' as const,
      festivalYear: doc.year,
      title: doc.title,
      personOrVendor: doc.issuedBy,
      date: doc.issueDate,
      referenceNo: doc.documentNo,
    })),
  ];
  recordDeletionTombstones(db, tombstones);
  const ledger = ensureTombstoneLedger(db);
  ledger.lastFullPurgeAt = new Date().toISOString();

  const currentYear = new Date().getFullYear();
  db.donations = [];
  db.expenses = [];
  db.members = [];
  db.gallery = [];
  db.documents = [];
  db.events = [];
  db.inventory = [];
  db.tasks = [];
  db.visitors = [];
  db.volunteers = [];
  db.festivalYears = [
    {
      year: currentYear,
      openingBalance: 0,
      useAutoCarryForward: true,
      notes: `Ganeshotsav ${currentYear} financial year`,
      createdAt: new Date().toISOString(),
    },
  ];
  db.historicalSeedMigrated = true;

  // Clear stale pending AI action plans, selection prompts, and extracted record cards so erased data can never be re-imported
  if (Array.isArray(db.aiMessages)) {
    for (const msg of db.aiMessages) {
      msg.extractedRecords = undefined;
      msg.selectionPrompt = undefined;
      if (Array.isArray(msg.actionPlans)) {
        for (const plan of msg.actionPlans) {
          if (plan.status === 'pending') {
            plan.status = 'failed';
            plan.targetIds = [];
            plan.targets = [];
            plan.createPayload = undefined;
            plan.perRecordUpdates = undefined;
            plan.affectedCount = 0;
            plan.executionSummary = 'Cleared after permanent database purge.';
          }
        }
      }
    }
  }

  return counts;
}

export function getStorageDiagnostics(): {
  storageMode: 'supabase' | 'ephemeral-tmp' | 'local-file';
  supabaseConfigured: boolean;
  supabaseHydrated: boolean;
  supabaseTable: string | null;
  lastHydratedUpdatedAt: string | null;
  lastWriteVerifiedAt: string | null;
  lastSupabaseError: string | null;
} {
  const configured = isSupabaseConfigured();
  return {
    storageMode: configured ? 'supabase' : IS_VERCEL ? 'ephemeral-tmp' : 'local-file',
    supabaseConfigured: configured,
    supabaseHydrated: isSupabaseHydrated(),
    supabaseTable: getSupabaseTableName(),
    lastHydratedUpdatedAt: configured ? getLastHydratedUpdatedAt() : null,
    lastWriteVerifiedAt: configured ? getLastWriteVerifiedAt() : localWriteVerifiedAt,
    lastSupabaseError: getLastSupabaseError(),
  };
}

export function appendAuditLog(
  db: MandalDatabase,
  entry: Omit<AuditLog, 'id' | 'timestamp'>,
): void {
  db.auditLogs.unshift({
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (db.auditLogs.length > 500) {
    db.auditLogs = db.auditLogs.slice(0, 500);
  }
}

export function stripPasswordHash(user: StoredUser): AuthUser {
  const { passwordHash: _ignored, ...safeUser } = user;
  return safeUser;
}

export function generateNextMemberCode(members: Member[]): string {
  const year = new Date().getFullYear();
  let maxNum = members.length;
  for (const m of members) {
    const match = m.memberCode.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `GM-${year}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function generateNextReceiptNo(donations: Donation[], festivalYear?: number): string {
  const year = festivalYear || new Date().getFullYear();
  const shortYear = String(year).slice(-2);
  let maxNum = 0;
  for (const d of donations) {
    if (d.festivalYear !== year) continue;
    const match = d.receiptNo.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${shortYear}-${String(maxNum + 1).padStart(3, '0')}`;
}

export function nextId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

const MAX_REVOKED_SESSION_TOKENS = 1000;

/**
 * Returns the persisted DB fallback session secret if present, or generates & stores a new
 * 256-bit CSPRNG secret ONCE so restarts and hydrated serverless instances never rotate secrets.
 * Only called when neither SESSION_SECRET nor ADMIN_PASSCODE env vars are configured.
 */
export function getOrCreatePersistentSessionSecret(db: MandalDatabase): string {
  if (typeof db.authSessionSecret === 'string' && db.authSessionSecret.trim().length >= 32) {
    return db.authSessionSecret.trim();
  }
  const generated = crypto.randomBytes(32).toString('hex');
  db.authSessionSecret = generated;
  return generated;
}

/**
 * Records a revoked token's opaque JTI and expiry timestamp in the database (never stores raw tokens).
 * Expired entries are pruned automatically and capped at MAX_REVOKED_SESSION_TOKENS.
 */
export function recordRevokedSessionToken(
  db: MandalDatabase,
  entry: RevokedSessionTokenEntry,
): void {
  const now = Date.now();
  if (!entry.jti || entry.exp < now) return;
  const current = Array.isArray(db.revokedSessionTokens) ? db.revokedSessionTokens : [];
  const pruned = current.filter(
    (item) => item && typeof item.jti === 'string' && typeof item.exp === 'number' && item.exp >= now,
  );
  if (!pruned.some((item) => item.jti === entry.jti)) {
    pruned.push({ jti: entry.jti, exp: entry.exp });
  }
  db.revokedSessionTokens =
    pruned.length > MAX_REVOKED_SESSION_TOKENS
      ? pruned.slice(-MAX_REVOKED_SESSION_TOKENS)
      : pruned;
}

export function isSessionJtiRevoked(db: MandalDatabase, jti: string): boolean {
  if (!jti || !Array.isArray(db.revokedSessionTokens) || db.revokedSessionTokens.length === 0) {
    return false;
  }
  const now = Date.now();
  return db.revokedSessionTokens.some((entry) => entry.jti === jti && entry.exp >= now);
}

