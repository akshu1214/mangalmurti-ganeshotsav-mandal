-- Supabase Free Schema for Mangalmurti Ganeshotsav Mandal
-- Paste this into Supabase Dashboard -> SQL Editor -> Run (one-time setup).

create table if not exists public.mandal_state (
  id text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security with no public anon policies so only the
-- backend server (using SUPABASE_SERVICE_ROLE_KEY) can read or write data.
alter table public.mandal_state enable row level security;
