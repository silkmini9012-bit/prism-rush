-- Behavioural tests for schema.sql (run by tools/test-schema.sh against a throwaway cluster).
\set ON_ERROR_STOP on
grant select, insert, update on public.profiles, public.runs to authenticated;
grant usage on sequence public.runs_id_seq to authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000001', 'a@x.io', '{"nickname":"Alice"}'),
  ('00000000-0000-4000-8000-000000000002', 'b@x.io', '{"nickname":"alice"}'),   -- case-collides → suffixed
  ('00000000-0000-4000-8000-000000000003', null, '{}');                         -- anonymous guest

create temp table results (name text, ok boolean);
grant all on results to authenticated, anon;

insert into results select 'trigger creates profiles', count(*) = 3 from public.profiles;
insert into results select 'nickname collision gets suffix', exists (select 1 from public.profiles where nickname = 'alice-2');
insert into results select 'guest gets Guest- nickname', exists (select 1 from public.profiles where nickname like 'Guest-%');
insert into results select 'cap(1, 20s) = 3600', public.max_score_for(1, 20000) = 3600;
-- parity with src/core/verify.ts maxScoreFor (values computed by the TS implementation)
insert into results select 'cap parity with verify.ts (5 points)',
  public.max_score_for(10, 180000) = 617003 and public.max_score_for(33, 600000) = 13850931 and
  public.max_score_for(7, 75000) = 169756 and public.max_score_for(1, 20000) = 3600 and
  public.max_score_for(150, 3600000) = 862147887;

set role authenticated;
select set_config('test.uid', '00000000-0000-4000-8000-000000000001', false);
insert into results select 'too-short (19,999 ms) rejected', (public.submit_run('casual', 1, 100, 1, 1, 19999, 't') ->> 'reason') = 'too-short';
insert into results select '20,000 ms accepted', (public.submit_run('casual', 2, 100, 1, 1, 20000, 't') ->> 'verified')::boolean;
insert into results select 'score = cap accepted', (public.submit_run('casual', 3, public.max_score_for(5, 60000)::int, 5, 3, 60000, 't') ->> 'verified')::boolean;
insert into results select 'score = cap+1 rejected', (public.submit_run('casual', 4, public.max_score_for(5, 60000)::int + 1, 5, 3, 60000, 't') ->> 'reason') = 'score-cap';
insert into results select 'same seed twice → duplicate', (public.submit_run('casual', 2, 50, 1, 1, 30000, 't') ->> 'reason') = 'duplicate-seed';
-- v1.5.0: the combo counts to 99 (verify.ts parity)
insert into results select 'bad combo (100) → bad-shape', (public.submit_run('casual', 5, 50, 1, 100, 30000, 't') ->> 'reason') = 'bad-shape';
insert into results select 'combo 42 accepted', (public.submit_run('casual', 6, 50, 1, 42, 30000, 't') ->> 'verified')::boolean;
insert into results select 'daily run verified', (public.submit_run('daily', 20261201, 900, 2, 2, 45000, 't') ->> 'verified')::boolean;
-- direct insert of a verified row is blocked by RLS
do $$ begin
  begin
    insert into public.runs (user_id, mode, seed, score, level, max_combo, duration_ms, verified)
      values ('00000000-0000-4000-8000-000000000001', 'casual', 99, 999999, 1, 0, 30000, true);
    insert into results values ('RLS blocks forged verified insert', false);
  exception when others then insert into results values ('RLS blocks forged verified insert', true);
  end;
end $$;
-- inserting a run for another user is blocked
do $$ begin
  begin
    insert into public.runs (user_id, mode, seed, score, level, max_combo, duration_ms)
      values ('00000000-0000-4000-8000-000000000002', 'casual', 98, 1, 1, 0, 30000);
    insert into results values ('RLS blocks insert for other user', false);
  exception when others then insert into results values ('RLS blocks insert for other user', true);
  end;
end $$;
-- own profile readable, others' full rows hidden; updates only own
insert into results select 'profile: own row visible only', (select count(*) from public.profiles) = 1;
update public.profiles set shards = 777 where id = '00000000-0000-4000-8000-000000000002';
select set_config('test.uid', '00000000-0000-4000-8000-000000000002', false);
insert into results select 'profile: cannot update others', (select shards from public.profiles) = 0;
insert into results select 'runs: only verified visible', not exists (select 1 from public.runs where not verified);
select public.submit_run('casual', 7, 5000, 3, 4, 90000, 't');
select public.submit_run('casual', 8, 1600, 1, 1, 25000, 't'); -- worse run, same user
reset role;
-- views: one row per user, best score
insert into results select 'leaderboard_all: one best per user', (select count(*) from public.leaderboard_all) = 2
  and (select score from public.leaderboard_all where user_id = '00000000-0000-4000-8000-000000000002') = 5000;
insert into results select 'leaderboard_daily: daily seeds only', (select count(*) from public.leaderboard_daily) = 1
  and (select seed from public.leaderboard_daily) = 20261201;
insert into results select 'leaderboard_weekly has recent runs', (select count(*) from public.leaderboard_weekly) = 2;
insert into results select 'best_score maintained by RPC', (select best_score from public.profiles where nickname = 'Alice') = public.max_score_for(5, 60000);
-- anon may read the leaderboard but not call submit_run
set role anon;
insert into results select 'anon reads leaderboard', (select count(*) from public.leaderboard_all) = 2;
do $$ begin
  begin perform public.submit_run('casual', 9, 1, 1, 1, 30000, 't'); insert into results values ('anon cannot submit', false);
  exception when others then insert into results values ('anon cannot submit', true); end;
end $$;
reset role;
-- account deletion cascades
set role authenticated;
select set_config('test.uid', '00000000-0000-4000-8000-000000000002', false);
select public.delete_my_account();
reset role;
insert into results select 'delete_my_account cascades profile+runs',
  not exists (select 1 from public.profiles where id = '00000000-0000-4000-8000-000000000002')
  and not exists (select 1 from public.runs where user_id = '00000000-0000-4000-8000-000000000002');

select (case when ok then '✓ ' else '✗ ' end) || name as result from results;
select count(*) filter (where ok) || '/' || count(*) || ' schema checks passed' as summary from results;
do $$ begin if exists (select 1 from results where not ok) then raise exception 'schema tests failed'; end if; end $$;
