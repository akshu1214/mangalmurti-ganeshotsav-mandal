import type { MandalDatabase } from './store.ts';

interface SupabaseConfig {
  baseUrl: string;
  secretKey: string;
  table: string;
}

const VALID_TABLE_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const STATE_ROW_ID = 'primary';

function isJwtToken(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

function getSupabaseConfig(): SupabaseConfig | null {
  const rawUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const secretKey = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const rawTable = (process.env.SUPABASE_TABLE || 'mandal_state').trim();

  if (!rawUrl || !secretKey) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const table = VALID_TABLE_RE.test(rawTable) ? rawTable : 'mandal_state';
  return { baseUrl: rawUrl, secretKey, table };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

function buildHeaders(
  cfg: SupabaseConfig,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: cfg.secretKey,
    'Content-Type': 'application/json',
    ...extra,
  };
  // Legacy service_role keys are JWTs and accept Bearer auth; new sb_secret_* keys authenticate via apikey alone.
  if (isJwtToken(cfg.secretKey)) {
    headers.Authorization = `Bearer ${cfg.secretKey}`;
  }
  return headers;
}

/**
 * Loads the persisted Mandal database from Supabase Free on startup.
 * If the Supabase table exists and has no row yet, seeds it with `fallbackDb`.
 * Returns the hydrated database or null if Supabase is unconfigured or unreachable.
 */
export async function hydrateDatabaseFromSupabase(
  fallbackDb: MandalDatabase,
): Promise<MandalDatabase | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?id=eq.${encodeURIComponent(STATE_ROW_ID)}&select=payload,updated_at&limit=1`;
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(cfg, { Accept: 'application/json', 'Cache-Control': 'no-cache' }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      console.error(
        `Supabase hydration skipped (HTTP ${res.status}). Ensure supabase/schema.sql has been run in your Supabase SQL Editor.`,
      );
      return null;
    }

    const rows = (await res.json()) as Array<{ payload?: MandalDatabase }>;
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.payload) {
      const payload = rows[0].payload;
      if (Array.isArray(payload.members) && Array.isArray(payload.donations)) {
        console.log('Loaded Mandal database from Supabase.');
        return payload;
      }
    }

    // Table is empty: push initial database snapshot into Supabase
    await pushDatabaseToSupabase(fallbackDb);
    console.log('Initialized empty Supabase table with Mandal database.');
    return null;
  } catch (err) {
    console.error(
      'Supabase hydration error (continuing with local storage):',
      err instanceof Error ? err.message : 'Unknown error',
    );
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetches the latest persisted Mandal database row from Supabase without seeding.
 * Used on serverless platforms (e.g. Vercel) so warm instances always see writes
 * committed by other serverless instances.
 */
export async function fetchLatestDatabaseFromSupabase(): Promise<MandalDatabase | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?id=eq.${encodeURIComponent(STATE_ROW_ID)}&select=payload&limit=1`;
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(cfg, { Accept: 'application/json', 'Cache-Control': 'no-cache' }),
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as Array<{ payload?: MandalDatabase }>;
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.payload) {
      const payload = rows[0].payload;
      if (Array.isArray(payload.members) && Array.isArray(payload.donations)) {
        return payload;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function pushDatabaseToSupabase(db: MandalDatabase): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg) return;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?on_conflict=id`;
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(cfg, {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        id: STATE_ROW_ID,
        payload: db,
        updated_at: new Date().toISOString(),
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`Supabase sync failed (HTTP ${res.status}): ${errBody.slice(0, 300)}`);
    }
  } catch (err) {
    console.error(
      'Supabase sync error:',
      err instanceof Error ? err.message : 'Unknown error',
    );
  } finally {
    clearTimeout(timeout);
  }
}

// Serialized write queue so rapid back-to-back mutations always write the latest state in order
let syncChain: Promise<void> = Promise.resolve();
let pendingSnapshot: MandalDatabase | null = null;
let inFlightWrites = 0;

export function hasPendingSupabaseSync(): boolean {
  return pendingSnapshot !== null || inFlightWrites > 0;
}

export function queueSupabaseSync(db: MandalDatabase): void {
  if (!isSupabaseConfigured()) return;
  pendingSnapshot = structuredClone(db);
  inFlightWrites += 1;

  syncChain = syncChain
    .then(async () => {
      if (!pendingSnapshot) return;
      const toWrite = pendingSnapshot;
      pendingSnapshot = null;
      await pushDatabaseToSupabase(toWrite);
    })
    .finally(() => {
      inFlightWrites = Math.max(0, inFlightWrites - 1);
    });
}

export async function flushSupabaseSync(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  let guard = 0;
  while ((pendingSnapshot !== null || inFlightWrites > 0) && guard < 10) {
    guard += 1;
    await syncChain;
  }
  await syncChain;
}

