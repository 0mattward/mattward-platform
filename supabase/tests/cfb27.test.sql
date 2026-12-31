-- cfb27 invariants (PLAN A4, A6, A8, A16; SPEC D3, D15). Run with: npx supabase test db
begin;
select plan(35);

select ok(exists (select 1 from pg_namespace where nspname = 'cfb27'), 'schema cfb27 exists');

select is((select count(*)::int from pg_tables where schemaname = 'cfb27'
            and tablename in ('snapshots','box_scores','sync_settings','sync_state','sync_lease','sync_runs','admins','game_editions','season_results','player_index','players','discord_settings','discord_links','discord_posts','pickem_picks','api_keys','discord_weekly_posts')), 17,
          'cfb27 holds all seventeen tables');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'cfb27' and c.relkind = 'r' and c.relrowsecurity), 17,
          'RLS enabled on every cfb27 table');

select is((select count(*)::int from pg_tables t
           where t.schemaname = 'cfb27'
             and not exists (select 1 from pg_policies p where p.schemaname = 'cfb27' and p.tablename = t.tablename
                               and p.policyname = 'cfb27_app_all' and p.roles = array['cfb27_app']::name[])), 0,
          'every cfb27 table has the cfb27_app_all policy for cfb27_app');

select ok(not has_schema_privilege('anon', 'cfb27', 'USAGE') and not has_schema_privilege('authenticated', 'cfb27', 'USAGE'),
          'anon and authenticated have no USAGE on cfb27');

select ok(has_schema_privilege('cfb27_app', 'cfb27', 'USAGE'), 'cfb27_app can use schema cfb27');

select is((select count(*)::int from pg_tables t
           where t.schemaname = 'cfb27'
             and not (has_table_privilege('cfb27_app', format('%I.%I', t.schemaname, t.tablename), 'SELECT')
                  and has_table_privilege('cfb27_app', format('%I.%I', t.schemaname, t.tablename), 'INSERT')
                  and has_table_privilege('cfb27_app', format('%I.%I', t.schemaname, t.tablename), 'UPDATE')
                  and has_table_privilege('cfb27_app', format('%I.%I', t.schemaname, t.tablename), 'DELETE'))), 0,
          'cfb27_app has SELECT, INSERT, UPDATE, DELETE on every cfb27 table');

select ok(exists (select 1 from pg_roles where rolname = 'cfb27_app' and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb),
          'cfb27_app has no superuser, bypassrls, createrole or createdb');

select is((select count(*)::int from cfb27.sync_settings), 1, 'sync_settings holds exactly one row');

select is((select count(*)::int from cfb27.sync_state), 1, 'sync_state holds exactly one row');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
           where n.nspname = 'cfb27' and c.relkind in ('r','S','v')
             and (a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated')) or a.grantee = 0)), 0,
          'no anon, authenticated or PUBLIC grants on any cfb27 relation');

select ok(has_sequence_privilege('cfb27_app', 'cfb27.sync_runs_id_seq', 'USAGE')
          and not has_sequence_privilege('anon', 'cfb27.sync_runs_id_seq', 'USAGE')
          and not has_sequence_privilege('authenticated', 'cfb27.sync_runs_id_seq', 'USAGE'),
          'only cfb27_app can use the sync_runs sequence');

-- A table added later by the migration role inherits the grants (default privileges). Created and dropped in this transaction.
create table cfb27.pgtap_default_privs (id int);
select ok(has_table_privilege('cfb27_app', 'cfb27.pgtap_default_privs', 'SELECT')
          and not has_table_privilege('anon', 'cfb27.pgtap_default_privs', 'SELECT')
          and not has_table_privilege('authenticated', 'cfb27.pgtap_default_privs', 'SELECT'),
          'default privileges: a new cfb27 table is granted to cfb27_app only');
drop table cfb27.pgtap_default_privs;

select throws_ok($$insert into cfb27.sync_state (id) values (2)$$, '23514', null, 'sync_state rejects a second row');

select throws_ok($$insert into cfb27.sync_settings (id) values (2)$$, '23514', null, 'sync_settings rejects a second row');

select throws_ok($$insert into cfb27.admins (email) values ('no-at-sign')$$, '23514', null, 'admins reject an address with no @');

select throws_ok($$insert into cfb27.snapshots (endpoint, status, payload) values ('pgtap/ok', 'ok', null)$$,
                 '23514', null, 'snapshots reject status ok with a null payload');

select throws_ok($$insert into cfb27.snapshots (endpoint, status, payload) values ('pgtap/empty', 'empty', '{}'::jsonb)$$,
                 '23514', null, 'snapshots reject status empty with a payload');

select throws_ok($$insert into cfb27.admins (email) values ('PGTAP' || chr(64) || 'Example.test')$$,
                 '23514', null, 'admins reject an email that is not lower case');

select ok((select a.attcompression from pg_attribute a where a.attrelid = 'cfb27.snapshots'::regclass and a.attname = 'payload') = 'l',
          'snapshots.payload uses lz4 compression');

select ok((select a.attcompression from pg_attribute a where a.attrelid = 'cfb27.box_scores'::regclass and a.attname = 'payload') = 'l',
          'box_scores.payload uses lz4 compression');

select is((select count(*)::int from cron.job where jobname = 'cfb27-tick' and schedule = '* * * * *'
            and command = 'select cfb27.tick_request()'), 1,
          'cfb27-tick is scheduled every minute, exactly once');

select ok(exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'cfb27' and p.proname = 'tick_request' and p.prosecdef
                     and exists (select 1 from unnest(p.proconfig) c where c in ('search_path=""', 'search_path='))),
          'tick_request is security definer with an empty search_path');

select ok(not has_function_privilege('anon', 'cfb27.tick_request()', 'EXECUTE')
          and not has_function_privilege('authenticated', 'cfb27.tick_request()', 'EXECUTE')
          and not has_function_privilege('public', 'cfb27.tick_request()', 'EXECUTE'),
          'anon, authenticated and PUBLIC cannot execute tick_request');

-- Without Vault secrets the tick does nothing and raises nothing. Remove any secrets a developer set up locally,
-- inside this transaction only.
delete from vault.secrets where name in ('cfb27_tick_url', 'cfb27_cron_secret');
select lives_ok($$select cfb27.tick_request()$$, 'tick_request does nothing and raises no error without vault secrets');

select is((select edition from cfb27.sync_settings where id = 1), 'cfb27', 'sync_settings.edition defaults to cfb27');

select ok(has_sequence_privilege('cfb27_app', 'cfb27.season_results_id_seq', 'USAGE')
          and not has_sequence_privilege('anon', 'cfb27.season_results_id_seq', 'USAGE'),
          'only cfb27_app can use the season_results sequence');

insert into cfb27.season_results (edition, season, kind, title, team_name, person, source)
  values ('cfb27', 2026, 'award', 'Heisman Trophy', 'Delaware', 'Pgtap Player', 'manual');
select throws_ok($$insert into cfb27.season_results (edition, season, kind, title, team_name, person, source)
                   values ('cfb27', 2026, 'award', 'Heisman Trophy', 'Delaware', 'Pgtap Player', 'sync')$$,
                 '23505', null, 'season_results rejects a duplicate fact');

select throws_ok($$insert into cfb27.season_results (edition, season, kind, source) values ('nope', 2026, 'award', 'manual')$$,
                 '23503', null, 'season_results rejects an unknown edition');

select throws_ok($$insert into cfb27.season_results (edition, season, kind, source) values ('cfb27', 2026, 'mvp', 'manual')$$,
                 '23514', null, 'season_results rejects an unknown kind');

select is((select data_type || ':' || is_nullable from information_schema.columns
           where table_schema = 'cfb27' and table_name = 'player_index' and column_name = 'record'), 'jsonb:YES',
          'player_index.record is a nullable jsonb column');

select is((select count(*)::int from cfb27.discord_settings), 1, 'discord_settings holds exactly one row');

select throws_ok($$insert into cfb27.discord_settings (id) values (2)$$, '23514', null, 'discord_settings rejects a second row');

select throws_ok($$insert into cfb27.api_keys (name, key_prefix, key_hash) values ('pgtap', 'sots_ab', 'NOT-A-HASH')$$,
                 '23514', null, 'api_keys rejects a key_hash that is not sha256 hex');

select throws_ok($$insert into cfb27.discord_links (discord_user_id, member_name) values ('abc', 'Pgtap')$$,
                 '23514', null, 'discord_links rejects a Discord id that is not a snowflake');

select * from finish();
rollback;
