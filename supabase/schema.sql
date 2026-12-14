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

-- Optional verification query (run in SQL Editor to inspect live persisted record counts):
-- select
--   id,
--   updated_at,
--   jsonb_array_length(coalesce(payload->'donations', '[]'::jsonb)) as donations,
--   jsonb_array_length(coalesce(payload->'expenses', '[]'::jsonb)) as expenses,
--   jsonb_array_length(coalesce(payload->'members', '[]'::jsonb)) as members,
--   jsonb_array_length(coalesce(payload->'gallery', '[]'::jsonb)) as gallery,
--   jsonb_array_length(coalesce(payload->'documents', '[]'::jsonb)) as documents
-- from public.mandal_state
-- where id = 'primary';
