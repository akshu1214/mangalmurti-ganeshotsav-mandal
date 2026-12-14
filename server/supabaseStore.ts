import type { MandalDatabase } from './store.ts';

interface SupabaseConfig {
  baseUrl: string;
  secretKey: string;
  table: string;
}

export type SupabaseReadResult =
  | { status: 'unconfigured' }
  | { status: 'hydrated'; db: MandalDatabase; updatedAt?: string }
  | { status: 'empty' }
  | { status: 'error'; error: string; httpStatus?: number };

export interface SupabaseWriteResult {
  ok: boolean;
  httpStatus?: number;
  error?: string;
}

const VALID_TABLE_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const STATE_ROW_ID = 'primary';

let supabaseHydrated = false;
let lastSupabaseError: string | null = null;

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

export function isSupabaseHydrated(): boolean {
  return supabaseHydrated;
}

export function markSupabaseHydrated(value: boolean): void {
  supabaseHydrated = value;
  if (value) {
    lastSupabaseError = null;
  }
}

export function getLastSupabaseError(): string | null {
  return lastSupabaseError;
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

function formatSupabaseHttpError(status: number, body: string, action: string): string {
  const snippet = body.trim().slice(0, 260);
  if (status === 401 || status === 403) {
    return `Supabase ${action} rejected (HTTP ${status}). Verify SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY is configured (anon keys cannot access public.mandal_state when RLS is enabled). ${snippet}`.trim();
  }
  if (status === 404) {
    return `Supabase table not found (HTTP 404). Run supabase/schema.sql in your Supabase SQL Editor. ${snippet}`.trim();
  }
  return `Supabase ${action} failed (HTTP ${status}): ${snippet || 'Unexpected response'}`;
}

/**
 * Reads the persisted Mandal database row from Supabase without mutating or seeding anything.
 * Distinguishes between:
 *  - 'hydrated': existing persisted row loaded cleanly
 *  - 'empty': table responded HTTP 200 with 0 rows (fresh first-time setup)
 *  - 'error': network/timeout/auth/RLS/HTTP error (caller MUST NOT overwrite Supabase!)
 */
export async function readDatabaseRowFromSupabase(): Promise<SupabaseReadResult> {
  const cfg = getSupabaseConfig();
  if (!cfg) return { status: 'unconfigured' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?id=eq.${encodeURIComponent(STATE_ROW_ID)}&select=payload,updated_at&limit=1`;
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(cfg, {
        Accept: 'application/json',
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const error = formatSupabaseHttpError(res.status, errBody, 'read');
      lastSupabaseError = error;
      console.error(error);
      return { status: 'error', error, httpStatus: res.status };
    }

    const rows = (await res.json()) as Array<{ payload?: MandalDatabase; updated_at?: string }>;
    if (Array.isArray(rows) && rows.length > 0 && rows[0]?.payload) {
      const payload = rows[0].payload;
      if (
        payload &&
        typeof payload === 'object' &&
        Array.isArray(payload.members) &&
        Array.isArray(payload.donations)
      ) {
        lastSupabaseError = null;
        return { status: 'hydrated', db: payload, updatedAt: rows[0].updated_at };
      }
      const error = 'Supabase row payload is corrupted or missing required arrays.';
      lastSupabaseError = error;
      console.error(error);
      return { status: 'error', error };
    }

    lastSupabaseError = null;
    return { status: 'empty' };
  } catch (err) {
    const error = `Supabase read error: ${err instanceof Error ? err.message : 'Unknown error'}`;
    lastSupabaseError = error;
    console.error(error);
    return { status: 'error', error };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Inserts the initial empty row ONLY when no row with id='primary' exists yet.
 * Uses `resolution=ignore-duplicates` (PostgreSQL ON CONFLICT DO NOTHING) so concurrent
 * cold starts can NEVER overwrite existing user data.
 */
export async function initializeEmptySupabaseRow(
  emptyDb: MandalDatabase,
): Promise<SupabaseWriteResult> {
  const cfg = getSupabaseConfig();
  if (!cfg) return { ok: true };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?on_conflict=id`;
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(cfg, {
        Prefer: 'resolution=ignore-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        id: STATE_ROW_ID,
        payload: emptyDb,
        updated_at: new Date().toISOString(),
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const error = formatSupabaseHttpError(res.status, errBody, 'initial row insert');
      lastSupabaseError = error;
      console.error(error);
      return { ok: false, httpStatus: res.status, error };
    }

    lastSupabaseError = null;
    return { ok: true };
  } catch (err) {
    const error = `Supabase initial insert error: ${err instanceof Error ? err.message : 'Unknown error'}`;
    lastSupabaseError = error;
    console.error(error);
    return { ok: false, error };
  } finally {
    clearTimeout(timeout);
  }
}

async function pushDatabaseToSupabase(db: MandalDatabase): Promise<SupabaseWriteResult> {
  const cfg = getSupabaseConfig();
  if (!cfg) return { ok: true };

  if (!supabaseHydrated) {
    const error =
      'Blocked Supabase write because remote state has not been hydrated yet (prevents accidental overwrite).';
    lastSupabaseError = error;
    console.error(error);
    return { ok: false, error };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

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
      const error = formatSupabaseHttpError(res.status, errBody, 'write');
      lastSupabaseError = error;
      console.error(error);
      return { ok: false, httpStatus: res.status, error };
    }

    lastSupabaseError = null;
    return { ok: true };
  } catch (err) {
    const error = `Supabase write error: ${err instanceof Error ? err.message : 'Unknown error'}`;
    lastSupabaseError = error;
    console.error(error);
    return { ok: false, error };
  } finally {
    clearTimeout(timeout);
  }
}

// Serialized write queue so rapid back-to-back mutations always write the latest state in order
let syncChain: Promise<void> = Promise.resolve();
let pendingSnapshot: MandalDatabase | null = null;
let inFlightWrites = 0;
let pendingWriteError: string | null = null;

export function hasPendingSupabaseSync(): boolean {
  return pendingSnapshot !== null || inFlightWrites > 0;
}

export function queueSupabaseSync(db: MandalDatabase): void {
  if (!isSupabaseConfigured()) return;
  if (!supabaseHydrated) {
    throw new Error(
      'Database has not finished loading from Supabase yet. Please retry in a moment.',
    );
  }
  pendingSnapshot = structuredClone(db);
  pendingWriteError = null;
  inFlightWrites += 1;

  syncChain = syncChain
    .then(async () => {
      if (!pendingSnapshot) return;
      const toWrite = pendingSnapshot;
      pendingSnapshot = null;
      const result = await pushDatabaseToSupabase(toWrite);
      if (!result.ok) {
        pendingWriteError = result.error || 'Failed to persist changes to Supabase.';
      }
    })
    .finally(() => {
      inFlightWrites = Math.max(0, inFlightWrites - 1);
    });
}

export async function flushSupabaseSync(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  let guard = 0;
  while ((pendingSnapshot !== null || inFlightWrites > 0) && guard < 15) {
    guard += 1;
    await syncChain;
  }
  await syncChain;

  if (pendingWriteError) {
    const err = pendingWriteError;
    pendingWriteError = null;
    throw new Error(err);
  }
}
