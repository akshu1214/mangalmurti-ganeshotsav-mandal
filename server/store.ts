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
  getLastSupabaseError,
  hasPendingSupabaseSync,
  initializeEmptySupabaseRow,
  isSupabaseConfigured,
  isSupabaseHydrated,
  markSupabaseHydrated,
  queueSupabaseSync,
  readDatabaseRowFromSupabase,
} from './supabaseStore.ts';

export interface StoredUser extends AuthUser {
  passwordHash: string;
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
  };
}

let cachedDb: MandalDatabase | null = null;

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

function readLocalDatabaseFile(): MandalDatabase | null {
  try {
    if (!fs.existsSync(DB_FILE)) return null;
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as MandalDatabase;
    if (parsed && Array.isArray(parsed.members) && Array.isArray(parsed.donations)) {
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
    const tempPath = `${DB_FILE}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tempPath, DB_FILE);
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
}

export function loadDatabase(): MandalDatabase {
  if (cachedDb) {
    const currentYear = new Date().getFullYear();
    if (!cachedDb.festivalYears.some((y) => y.year === currentYear)) {
      cachedDb.festivalYears.push({
        year: currentYear,
        openingBalance: 0,
        useAutoCarryForward: true,
        notes: `Ganeshotsav ${currentYear} financial year`,
        createdAt: new Date().toISOString(),
      });
      cachedDb.festivalYears.sort((a, b) => a.year - b.year);
      if (!isSupabaseConfigured() || isSupabaseHydrated()) {
        saveDatabase(cachedDb);
      }
    }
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
    if (normalized) {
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
    markSupabaseHydrated(true);
    writeLocalDatabaseFile(cachedDb);
    if (normalized) {
      queueSupabaseSync(cachedDb);
      await flushSupabaseSync();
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
      markSupabaseHydrated(true);
      writeLocalDatabaseFile(cachedDb);
      console.log('Initialized empty Supabase table cleanly (no demo seed data).');
      return;
    }
    cachedDb = emptyDb;
    markSupabaseHydrated(true);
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
    await flushSupabaseSync();
  }

  const readRes = await readDatabaseRowFromSupabase();
  if (readRes.status === 'hydrated') {
    const normalized = ensureDatabaseShape(readRes.db);
    cachedDb = readRes.db;
    markSupabaseHydrated(true);
    writeLocalDatabaseFile(cachedDb);
    if (normalized) {
      queueSupabaseSync(cachedDb);
      await flushSupabaseSync();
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
    cachedDb = emptyDb;
    markSupabaseHydrated(true);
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

export function hasPendingDatabaseWrites(): boolean {
  return hasPendingSupabaseSync();
}

export async function flushDatabaseStorage(): Promise<void> {
  await flushSupabaseSync();
}

export function saveDatabase(db: MandalDatabase): void {
  if (isSupabaseConfigured() && !isSupabaseHydrated()) {
    throw new Error(
      'Cannot save changes because Supabase has not been hydrated. Please refresh and try again.',
    );
  }
  cachedDb = db;
  writeLocalDatabaseFile(db);
  queueSupabaseSync(db);
}

/**
 * Permanently deletes all Mandal business records (donations, expenses, members, gallery,
 * documents, historical years, and legacy arrays) while strictly preserving user accounts,
 * authentication settings, Mandal settings, and database schema.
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

  return counts;
}

export function getStorageDiagnostics(): {
  storageMode: 'supabase' | 'ephemeral-tmp' | 'local-file';
  supabaseConfigured: boolean;
  supabaseHydrated: boolean;
  lastSupabaseError: string | null;
} {
  const configured = isSupabaseConfigured();
  return {
    storageMode: configured ? 'supabase' : IS_VERCEL ? 'ephemeral-tmp' : 'local-file',
    supabaseConfigured: configured,
    supabaseHydrated: isSupabaseHydrated(),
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
