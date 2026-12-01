-- Seed data for local development of todaily (docs/03-data-model.md §6). Ported from DailyGameTracker seed.sql.
-- Runs after migrations on `npx supabase db reset`. Never run against hosted projects.
-- Seed users have no password; they sign in with the email code flow. Dates are relative to the seed users' local date in America/Chicago.

-- 1. Auth users (email confirmed 21 days ago: returning users, see src/server/first-sign-in.ts) and their email identities.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '',
       now() - interval '21 days', '', '', '', '',
       '{"provider":"email","providers":["email"]}', '{}', now(), now()
from (values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, 'ada@example.test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid, 'ben@example.test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid, 'cy@example.test'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid, 'dee@example.test')
) as u (id, email);

insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true, 'phone_verified', false),
       'email', now(), now(), now()
from auth.users u
where u.email like '%@example.test';

-- 2. Profiles.
insert into todaily.profiles (id, username, display_name, avatar_emoji, timezone, is_admin) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'ada', 'Ada', '🦉', 'America/Chicago', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ben', 'Ben', '🦊', 'America/Chicago', false),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'cyrus', 'Cy', '🐙', 'America/Chicago', false),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'dee', 'Dee', '🐸', 'America/Chicago', false);

-- 3. Groups and memberships. Created 20 days ago so earlier weeks are navigable.
insert into todaily.groups (id, name, invite_code, created_by, created_at) values
  ('5a5a5a5a-0000-4000-8000-000000000001', 'Squad', 'squadinvite1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now() - interval '20 days'),
  ('5a5a5a5a-0000-4000-8000-000000000002', 'Duo',   'duoinvite002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', now() - interval '20 days');

insert into todaily.group_members (group_id, user_id, role, joined_at) values
  ('5a5a5a5a-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner',  now() - interval '20 days'),
  ('5a5a5a5a-0000-4000-8000-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'member', now() - interval '19 days'),
  ('5a5a5a5a-0000-4000-8000-000000000001', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'member', now() - interval '18 days'),
  ('5a5a5a5a-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'owner',  now() - interval '20 days'),
  ('5a5a5a5a-0000-4000-8000-000000000002', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'member', now() - interval '17 days');

-- 4. Games, as ensureBuiltinGame() creates them (values from src/lib/parser/builtins.ts).
--    Krillion has no built-in epoch; the seed sets the anchor a first submission would have set (#122 = today).
insert into todaily.games (id, slug, name, url, status, kind, direction, max_value, unit, def, epoch_date, epoch_number) values
  ('9a9a9a9a-0000-4000-8000-000000000001', 'wordle',        'Wordle',        'https://www.nytimes.com/games/wordle',  'builtin', 'count',   'lower',  6,    null, null, '2021-06-19', 0),
  ('9a9a9a9a-0000-4000-8000-000000000002', 'queens',        'Queens',        'https://www.linkedin.com/games/queens', 'builtin', 'time',    'lower',  null, null, null, '2024-05-01', 1),
  ('9a9a9a9a-0000-4000-8000-000000000003', 'krillion',      'Krillion',      'https://krillion.io',                   'builtin', 'score',   'higher', null, null, null, (now() at time zone 'America/Chicago')::date, 122),
  ('9a9a9a9a-0000-4000-8000-000000000004', 'enclose-horse', 'enclose.horse', 'https://enclose.horse',                 'builtin', 'percent', 'higher', 100,  null, null, null, null);

-- 5. Results. n = days before today (0..13). Gaps: Ben skips n = 5; Cy skips n = 2 and n = 9.
--    Wordle: Ada 3 + n%3, Ben 4 - n%2, Cy 5 - n%3; Cy fails (X/6) on n = 4.
--    Queens (seconds): Ada 90 + 10*(n%4), Ben 100 + 5*(n%5), Cy 95 + 7*(n%3); Cy plays Queens on even n only.
with days as (select n, (now() at time zone 'America/Chicago')::date - n as d from generate_series(0, 13) as n),
squad (uid, who) as (values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, 'ada'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid, 'ben'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid, 'cy')
),
played as (
  select s.uid, s.who, days.n, days.d from squad s cross join days
  where not (s.who = 'ben' and days.n = 5) and not (s.who = 'cy' and days.n in (2, 9))
),
wordle as (
  select uid, d, (d - date '2021-06-19')::text as key,
         case who when 'ada' then 3 + n % 3 when 'ben' then 4 - n % 2 else 5 - n % 3 end as v,
         (who = 'cy' and n = 4) as failed
  from played
)
insert into todaily.results (user_id, game_id, puzzle_key, puzzle_date, metric_value, failed, display_value, raw_text, source, created_at)
select uid, '9a9a9a9a-0000-4000-8000-000000000001', key, d,
       case when failed then 7 else v end, failed,
       case when failed then 'X/6' else v || '/6' end,
       format('Wordle %s %s/6', to_char(key::int, 'FM9,999'), case when failed then 'X' else v::text end),
       'paste', d + time '09:00'
from wordle;

with days as (select n, (now() at time zone 'America/Chicago')::date - n as d from generate_series(0, 13) as n),
squad (uid, who) as (values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'::uuid, 'ada'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid, 'ben'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid, 'cy')
),
played as (
  select s.uid, s.who, days.n, days.d from squad s cross join days
  where not (s.who = 'ben' and days.n = 5)
    and not (s.who = 'cy' and (days.n in (2, 9) or days.n % 2 = 1))
),
queens as (
  select uid, d, (d - date '2024-05-01' + 1)::text as key,
         case who when 'ada' then 90 + 10 * (n % 4) when 'ben' then 100 + 5 * (n % 5) else 95 + 7 * (n % 3) end as secs
  from played
)
insert into todaily.results (user_id, game_id, puzzle_key, puzzle_date, metric_value, failed, display_value, raw_text, source, created_at)
select uid, '9a9a9a9a-0000-4000-8000-000000000002', key, d, secs, false,
       format('%s:%s', secs / 60, lpad((secs % 60)::text, 2, '0')),
       format('Queens #%s | %s:%s', key, secs / 60, lpad((secs % 60)::text, 2, '0')),
       'share_target', d + time '10:00'
from queens;

-- Krillion: Ada only, n = 0..6 (one player, so it never counts on a leaderboard).
insert into todaily.results (user_id, game_id, puzzle_key, puzzle_date, metric_value, failed, display_value, raw_text, source, created_at)
select 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '9a9a9a9a-0000-4000-8000-000000000003',
       (122 - n)::text, (now() at time zone 'America/Chicago')::date - n, 300 + 10 * n, false, (300 + 10 * n)::text,
       format(E'Krillion #%s \U0001F990\n%s', 122 - n, 300 + 10 * n), 'paste', ((now() at time zone 'America/Chicago')::date - n) + time '11:00'
from generate_series(0, 6) as n;

-- 4. dynastyff server role (local only). Migrations create it nologin; production sets its own password at D3.
alter role dynastyff_app with login password 'dynastyff_local';
-- 5. cfb27 server role (local only). The CFB27 site DB tests connect as cfb27_app with this password.
alter role cfb27_app with login password 'cfb27_local';
