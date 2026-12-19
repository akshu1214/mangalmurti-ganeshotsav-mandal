import type { MandalDatabase } from './store.ts';

interface SupabaseConfig {
  baseUrl: string;
  secretKey: string;
  table: string;
}

export type SupabaseReadResult =
  | { status: 'unconfigured' }
  | { status: 'hydrated'; db: MandalDatabase; updatedAt: string | null }
  | { status: 'empty' }
  | { status: 'error'; error: string; httpStatus?: number };

export interface SupabaseWriteResult {
  ok: boolean;
  httpStatus?: number;
  conflict?: boolean;
  updatedAt?: string | null;
  committedPayload?: MandalDatabase;
  error?: string;
}

const VALID_TABLE_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const STATE_ROW_ID = 'primary';

let supabaseHydrated = false;
let lastHydratedUpdatedAt: string | null = null;
let lastWriteVerifiedAt: string | null = null;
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

export function getSupabaseTableName(): string | null {
  return getSupabaseConfig()?.table ?? null;
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig() !== null;
}

export function isSupabaseHydrated(): boolean {
  return supabaseHydrated;
}

export function markSupabaseHydrated(value: boolean, updatedAt?: string | null): void {
  supabaseHydrated = value;
  if (value) {
    lastSupabaseError = null;
    if (updatedAt !== undefined) {
      lastHydratedUpdatedAt = updatedAt;
    }
  } else {
    lastHydratedUpdatedAt = null;
  }
}

export function getLastSupabaseError(): string | null {
  return lastSupabaseError;
}

export function getLastWriteVerifiedAt(): string | null {
  return lastWriteVerifiedAt;
}

export function getLastHydratedUpdatedAt(): string | null {
  return lastHydratedUpdatedAt;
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
 *  - 'hydrated': existing persisted row loaded cleanly (with exact updated_at version token)
 *  - 'empty': table responded HTTP 200 with 0 rows (fresh first-time setup)
 *  - 'error': network/timeout/auth/RLS/HTTP error (caller MUST NOT overwrite Supabase!)
 */
export async function readDatabaseRowFromSupabase(): Promise<SupabaseReadResult> {
  const cfg = getSupabaseConfig();
  if (!cfg) return { status: 'unconfigured' };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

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
        return {
          status: 'hydrated',
          db: payload,
          updatedAt: typeof rows[0].updated_at === 'string' ? rows[0].updated_at : null,
        };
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
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?on_conflict=id&select=id,updated_at`;
    const nowIso = new Date().toISOString();
    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(cfg, {
        Prefer: 'resolution=ignore-duplicates,return=representation',
      }),
      body: JSON.stringify({
        id: STATE_ROW_ID,
        payload: emptyDb,
        updated_at: nowIso,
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

    const rows = (await res.json().catch(() => [])) as Array<{ updated_at?: string }>;
    lastSupabaseError = null;
    return {
      ok: true,
      updatedAt: typeof rows[0]?.updated_at === 'string' ? rows[0].updated_at : null,
    };
  } catch (err) {
    const error = `Supabase initial insert error: ${err instanceof Error ? err.message : 'Unknown error'}`;
    lastSupabaseError = error;
    console.error(error);
    return { ok: false, error };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Commits the full Mandal database state to Supabase with:
 *  - Optimistic concurrency (compare-and-swap on updated_at) so a stale serverless instance
 *    can NEVER silently overwrite and resurrect records deleted by another instance.
 *  - `return=representation` so PostgreSQL confirms the row was actually written and returns
 *    the exact persisted updated_at timestamp and payload.
 */
async function pushDatabaseToSupabase(
  db: MandalDatabase,
  expectedUpdatedAt: string | null,
): Promise<SupabaseWriteResult> {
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
  const timeout = setTimeout(() => controller.abort(), 20000);

  try {
    const nowIso = new Date().toISOString();
    let res: Response;

    if (expectedUpdatedAt) {
      // Compare-and-swap PATCH: only commits if updated_at still matches what we read
      const url =
        `${cfg.baseUrl}/rest/v1/${cfg.table}` +
        `?id=eq.${encodeURIComponent(STATE_ROW_ID)}` +
        `&updated_at=eq.${encodeURIComponent(expectedUpdatedAt)}` +
        `&select=id,updated_at,payload`;
      res = await fetch(url, {
        method: 'PATCH',
        headers: buildHeaders(cfg, {
          Prefer: 'return=representation',
        }),
        body: JSON.stringify({
          payload: db,
          updated_at: nowIso,
        }),
        cache: 'no-store',
        signal: controller.signal,
      });
    } else {
      const url = `${cfg.baseUrl}/rest/v1/${cfg.table}?on_conflict=id&select=id,updated_at,payload`;
      res = await fetch(url, {
        method: 'POST',
        headers: buildHeaders(cfg, {
          Prefer: 'resolution=merge-duplicates,return=representation',
        }),
        body: JSON.stringify({
          id: STATE_ROW_ID,
          payload: db,
          updated_at: nowIso,
        }),
        cache: 'no-store',
        signal: controller.signal,
      });
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const error = formatSupabaseHttpError(res.status, errBody, 'write');
      lastSupabaseError = error;
      console.error(error);
      return { ok: false, httpStatus: res.status, error };
    }

    const rows = (await res.json().catch(() => [])) as Array<{
      id?: string;
      updated_at?: string;
      payload?: MandalDatabase;
    }>;

    if (!Array.isArray(rows) || rows.length === 0) {
      if (expectedUpdatedAt) {
        const error =
          'Database changed concurrently in another session or tab. Blocked stale overwrite to protect deleted records — please refresh and retry.';
        lastSupabaseError = error;
        console.warn('Supabase optimistic concurrency conflict prevented stale overwrite.');
        return { ok: false, httpStatus: 409, conflict: true, error };
      }
      const error = 'Supabase write returned 0 updated rows. Database changes were NOT confirmed.';
      lastSupabaseError = error;
      console.error(error);
      return { ok: false, httpStatus: 500, error };
    }

    const committedUpdatedAt =
      typeof rows[0].updated_at === 'string' ? rows[0].updated_at : nowIso;
    lastHydratedUpdatedAt = committedUpdatedAt;
    lastWriteVerifiedAt = new Date().toISOString();
    lastSupabaseError = null;
    return {
      ok: true,
      updatedAt: committedUpdatedAt,
      committedPayload: rows[0].payload,
    };
  } catch (err) {
    const error = `Supabase write error: ${err instanceof Error ? err.message : 'Unknown error'}`;
    lastSupabaseError = error;
    console.error(error);
    return { ok: false, error };
  } finally {
    clearTimeout(timeout);
  }
}

// Serialized write queue where each queued write retains its own outcome and cannot be silenced by later queues
interface QueuedWriteEntry {
  snapshot: MandalDatabase;
  promise: Promise<SupabaseWriteResult>;
}

let syncChain: Promise<void> = Promise.resolve();
let pendingEntries: QueuedWriteEntry[] = [];
let inFlightWrites = 0;

export function hasPendingSupabaseSync(): boolean {
  return pendingEntries.length > 0 || inFlightWrites > 0;
}

export function queueSupabaseSync(db: MandalDatabase): Promise<SupabaseWriteResult> {
  if (!isSupabaseConfigured()) {
    return Promise.resolve({ ok: true });
  }
  if (!supabaseHydrated) {
    throw new Error(
      'Database has not finished loading from Supabase yet. Please retry in a moment.',
    );
  }

  const snapshot = structuredClone(db);
  inFlightWrites += 1;

  let resolveEntry!: (result: SupabaseWriteResult) => void;
  const entryPromise = new Promise<SupabaseWriteResult>((resolve) => {
    resolveEntry = resolve;
  });

  const entry: QueuedWriteEntry = { snapshot, promise: entryPromise };
  pendingEntries.push(entry);

  syncChain = syncChain
    .then(async () => {
      const idx = pendingEntries.indexOf(entry);
      if (idx === -1) return;
      pendingEntries.splice(idx, 1);

      const result = await pushDatabaseToSupabase(entry.snapshot, lastHydratedUpdatedAt);
      resolveEntry(result);
    })
    .catch((err) => {
      resolveEntry({
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected Supabase sync failure.',
      });
    })
    .finally(() => {
      inFlightWrites = Math.max(0, inFlightWrites - 1);
    });

  return entryPromise;
}

export async function flushSupabaseSync(): Promise<SupabaseWriteResult[]> {
  if (!isSupabaseConfigured()) return [];

  const tracked: Promise<SupabaseWriteResult>[] = pendingEntries.map((e) => e.promise);
  let guard = 0;
  while ((pendingEntries.length > 0 || inFlightWrites > 0) && guard < 20) {
    guard += 1;
    for (const e of pendingEntries) {
      if (!tracked.includes(e.promise)) {
        tracked.push(e.promise);
      }
    }
    await syncChain;
  }
  await syncChain;

  const results = await Promise.all(tracked);
  const failed = results.find((r) => !r.ok);
  if (failed) {
    const err = new Error(failed.error || 'Failed to persist changes to Supabase.');
    (err as Error & { httpStatus?: number; conflict?: boolean }).httpStatus = failed.httpStatus;
    (err as Error & { httpStatus?: number; conflict?: boolean }).conflict = failed.conflict;
    throw err;
  }
  return results;
}
