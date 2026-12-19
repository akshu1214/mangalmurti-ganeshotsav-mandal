-- Supabase Schema for Mangalmurti Ganeshotsav Mandal (UtsavMandala)
-- Paste into Supabase Dashboard -> SQL Editor -> Run (one-time setup).
-- Note: This schema contains NO triggers, NO cron jobs, and NO automatic seed/restore scripts.
-- All deletions from the application permanently overwrite payload in public.mandal_state.

create table if not exists public.mandal_state (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security with no public anon policies so ONLY the backend server
-- using SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY (never the anon key) can read or write.
alter table public.mandal_state enable row level security;

-- Optional verification query (run in SQL Editor to inspect live persisted record counts
-- and non-PII permanent deletion tombstone watermark):
-- select
--   id,
--   updated_at,
--   jsonb_array_length(coalesce(payload->'donations', '[]'::jsonb)) as donations,
--   jsonb_array_length(coalesce(payload->'expenses', '[]'::jsonb)) as expenses,
--   jsonb_array_length(coalesce(payload->'members', '[]'::jsonb)) as members,
--   jsonb_array_length(coalesce(payload->'events', '[]'::jsonb)) as events,
--   jsonb_array_length(coalesce(payload->'inventory', '[]'::jsonb)) as inventory,
--   jsonb_array_length(coalesce(payload->'tasks', '[]'::jsonb)) as tasks,
--   jsonb_array_length(coalesce(payload->'visitors', '[]'::jsonb)) as visitors,
--   jsonb_array_length(coalesce(payload->'volunteers', '[]'::jsonb)) as volunteers,
--   jsonb_array_length(coalesce(payload->'gallery', '[]'::jsonb)) as gallery,
--   jsonb_array_length(coalesce(payload->'documents', '[]'::jsonb)) as documents,
--   jsonb_array_length(coalesce(payload->'deletionTombstones'->'deletedRecordIds', '[]'::jsonb)) as tombstoned_ids,
--   payload->'deletionTombstones'->>'lastFullPurgeAt' as last_full_purge_at
-- from public.mandal_state
-- where id = 'primary';
--
-- LONG-TERM BACKUP & RESTORATION POLICY (REQUIRED FOR 5–10+ YEAR NON-RESURRECTION):
-- 1. Supabase automatic daily backups / Point-in-Time Recovery (PITR) snapshots are immutable
--    for their configured retention window (default: 7 days on Pro, custom on Enterprise).
--    Configure backup retention in Supabase Dashboard -> Settings -> Backups to match legal/audit rules.
-- 2. BEFORE restoring any older backup or PITR snapshot, export the current row's
--    `payload->'deletionTombstones'` JSON (contains ONLY non-PII opaque IDs & SHA-256 hashes).
-- 3. AFTER restoring an older snapshot, immediately purge any records whose ID or SHA-256
--    fingerprint appears in the preserved tombstone ledger, and merge the tombstone ledger back
--    so permanently deleted records can NEVER be reintroduced into active application data.
-- 4. Keep this table free of triggers, cron jobs, or seed scripts so restarts/deployments
--    never recreate deleted records.

