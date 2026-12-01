-- PRISM RUSH — Supabase schema (stage 3, v1.2.0)
-- Run once in the Supabase SQL editor. Idempotent: safe to re-run after edits.
-- The client only ever uses the ANON key; every privileged rule lives here (RLS + SECURITY DEFINER).
-- The score cap MUST stay identical to src/core/verify.ts (maxScoreFor / checkRun).

-- ───────────────────────── tables ─────────────────────────

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nickname    text not null unique
              check (char_length(nickname) between 2 and 16 and nickname ~ '^[[:alnum:]_. -]+$'),
  best_score  integer not null default 0 check (best_score >= 0),
  shards      integer not null default 0 check (shards >= 0),
  upgrades    jsonb   not null default '{}'::jsonb,
  skins       jsonb   not null default '{}'::jsonb,
  streak      integer not null default 0 check (streak >= 0),
  last_play   date,
  progress    jsonb, -- full client save (SaveV2 minus device settings) for lossless sync
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.runs (
  id             bigserial primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  mode           text not null check (mode in ('daily', 'casual')),
  seed           integer not null check (seed >= 0),
  score          integer not null check (score >= 0),
  level          integer not null check (level between 1 and 200),
  max_combo      integer not null check (max_combo between 0 and 9),
  duration_ms    integer not null check (duration_ms >= 0),
  client_version text not null default '',
  verified       boolean not null default false,
  created_at     timestamptz not null default now()
);

create index if not exists runs_lb_idx   on public.runs (verified, created_at desc);
create index if not exists runs_seed_idx on public.runs (user_id, seed) where verified;
-- one verified run per (user, seed) — enforced by the RPC and backed by this index
create unique index if not exists runs_one_verified_per_seed on public.runs (user_id, seed) where verified;

-- ───────────────────────── profile bootstrap ─────────────────────────

-- every new auth user (email or anonymous) gets a profile; nickname from sign-up metadata,
-- else Guest-XXXXXX; collisions get a numeric suffix.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  base text := coalesce(nullif(trim(new.raw_user_meta_data ->> 'nickname'), ''), 'Guest-' || substr(replace(new.id::text, '-', ''), 1, 6));
  nick text := left(base, 16);
  n int := 1;
begin
  while exists (select 1 from public.profiles where lower(nickname) = lower(nick)) loop
    n := n + 1;
    nick := left(base, 16 - char_length(n::text) - 1) || '-' || n;
  end loop;
  insert into public.profiles (id, nickname) values (new.id, nick) on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────── RLS ─────────────────────────

alter table public.profiles enable row level security;
alter table public.runs     enable row level security;

-- profiles: only the owner may read their full row or update it
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles for select using (auth.uid() = id);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
-- no insert/delete policies: rows are created by the trigger and removed by account deletion

-- public part of a profile = nickname + best score only (no shards/upgrades/progress)
create or replace view public.public_profiles with (security_barrier) as
  select id, nickname, best_score from public.profiles;

-- runs: a user may insert only their own UNVERIFIED rows; everyone may read verified rows only.
-- (Verified rows are written exclusively by submit_run, which runs as the table owner.)
drop policy if exists runs_insert_own on public.runs;
create policy runs_insert_own on public.runs for insert with check (auth.uid() = user_id and verified = false);
drop policy if exists runs_select_verified on public.runs;
create policy runs_select_verified on public.runs for select using (verified);

-- column-level hardening: clients can't touch these through the table API
revoke update (id, created_at) on public.profiles from anon, authenticated;
revoke update, delete on public.runs from anon, authenticated;

-- ───────────────────────── leaderboards ─────────────────────────
-- verified runs only, one best run per user (score desc, earlier first on ties)

create or replace view public.leaderboard_all as
  select distinct on (r.user_id) r.user_id, p.nickname, r.score, r.level, r.mode, r.seed, r.created_at
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.verified
  order by r.user_id, r.score desc, r.created_at asc;

create or replace view public.leaderboard_weekly as
  select distinct on (r.user_id) r.user_id, p.nickname, r.score, r.level, r.mode, r.seed, r.created_at
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.verified and r.created_at >= now() - interval '7 days'
  order by r.user_id, r.score desc, r.created_at asc;

-- "today": daily-challenge runs. The client filters by seed = its local YYYYMMDD; one best per
-- (user, seed). A 2-day window keeps every timezone's "today" in the view.
create or replace view public.leaderboard_daily as
  select distinct on (r.user_id, r.seed) r.user_id, p.nickname, r.score, r.level, r.mode, r.seed, r.created_at
  from public.runs r join public.profiles p on p.id = r.user_id
  where r.verified and r.mode = 'daily' and r.created_at >= now() - interval '2 days'
  order by r.user_id, r.seed, r.score desc, r.created_at asc;

-- views run with the owner's rights (so they can join profiles) but only expose public columns
grant select on public.leaderboard_all, public.leaderboard_weekly, public.leaderboard_daily, public.public_profiles to anon, authenticated;

-- ───────────────────────── RPCs ─────────────────────────

-- mirror of verify.ts: cap = 3600 · level^1.9 · max(1, minutes)^0.7 (v1.4 refit with fever, tools/bounds.ts)
create or replace function public.max_score_for(p_level int, p_duration_ms int)
returns bigint language sql immutable as $$
  select floor(3600 * power(greatest(1, p_level)::numeric, 1.9) * power(greatest(1, p_duration_ms / 60000.0), 0.7))::bigint
$$;

create or replace function public.submit_run(
  p_mode text, p_seed int, p_score int, p_level int, p_max_combo int, p_duration_ms int, p_client_version text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  reason text := null;
  ok boolean;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if p_mode not in ('daily', 'casual') or p_seed < 0 or p_score < 0 or p_level < 1 or p_level > 200
     or p_max_combo < 0 or p_max_combo > 99 or p_duration_ms < 0 then
    reason := 'bad-shape';
  elsif p_duration_ms < 20000 then
    reason := 'too-short';
  elsif p_score > public.max_score_for(p_level, p_duration_ms) then
    reason := 'score-cap';
  elsif exists (select 1 from public.runs where user_id = uid and seed = p_seed and verified) then
    reason := 'duplicate-seed';
  end if;
  ok := reason is null;
  insert into public.runs (user_id, mode, seed, score, level, max_combo, duration_ms, client_version, verified)
  values (uid, p_mode, greatest(p_seed, 0), greatest(p_score, 0), least(greatest(p_level, 1), 200),
          least(greatest(p_max_combo, 0), 9), greatest(p_duration_ms, 0), left(coalesce(p_client_version, ''), 32), ok);
  if ok then
    update public.profiles set best_score = greatest(best_score, p_score), last_play = current_date, updated_at = now() where id = uid;
  end if;
  return jsonb_build_object('verified', ok, 'reason', reason);
end $$;

create or replace function public.set_nickname(new_nickname text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  update public.profiles set nickname = trim(new_nickname), updated_at = now() where id = auth.uid();
end $$;

-- account deletion: removes the auth user; profiles + runs cascade
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.submit_run(text, int, int, int, int, int, text) from public, anon;
grant execute on function public.submit_run(text, int, int, int, int, int, text) to authenticated;
revoke all on function public.set_nickname(text) from public, anon;
grant execute on function public.set_nickname(text) to authenticated;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.max_score_for(int, int) to anon, authenticated;
