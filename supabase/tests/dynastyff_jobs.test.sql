-- dynastyff background jobs (SPEC §6; PLAYBOOK T2.3a). Run with: npx supabase test db
begin;
select plan(13);

select ok(exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net')
          and exists (select 1 from pg_extension where extname = 'supabase_vault'),
          'pg_cron, pg_net and supabase_vault are installed');

select is((select count(*)::int from cron.job where jobname = 'dynastyff-tick' and schedule = '* * * * *'
            and command = 'select dynastyff.tick_request()'), 1,
          'dynastyff-tick is scheduled every minute, exactly once');

select ok(exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'dynastyff' and p.proname = 'tick_request' and p.prosecdef
                     and exists (select 1 from unnest(p.proconfig) c where c in ('search_path=""', 'search_path=')) ),
          'tick_request is security definer with an empty search_path');

-- Without Vault secrets the tick does nothing and raises nothing. Remove any secrets a developer set up locally,
-- inside this transaction only.
delete from vault.secrets where name in ('dynastyff_tick_url', 'dynastyff_cron_secret');
select lives_ok($$select dynastyff.tick_request()$$, 'tick_request does nothing and raises no error without vault secrets');

select vault.create_secret('http://127.0.0.1:9/api/jobs/tick', 'dynastyff_tick_url');
select lives_ok($$select dynastyff.tick_request()$$, 'tick_request does nothing when only the URL secret exists');
delete from vault.secrets where name = 'dynastyff_tick_url';

select ok(not has_function_privilege('anon', 'dynastyff.tick_request()', 'EXECUTE')
          and not has_function_privilege('authenticated', 'dynastyff.tick_request()', 'EXECUTE')
          and not has_function_privilege('public', 'dynastyff.tick_request()', 'EXECUTE'),
          'anon, authenticated and PUBLIC cannot execute tick_request');
select ok(has_function_privilege('postgres', 'dynastyff.tick_request()', 'EXECUTE'), 'postgres (the cron owner) can execute tick_request');

select ok(not has_schema_privilege('anon', 'dynastyff', 'USAGE') and not has_schema_privilege('authenticated', 'dynastyff', 'USAGE'),
          'anon and authenticated cannot reach the dynastyff schema');


-- Tick lease (20261202001100): one row per runner name, RLS on, the server role only.
select ok((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'dynastyff' and c.relname = 'job_lease'),
          'job_lease has row level security');
select ok(has_table_privilege('dynastyff_app', 'dynastyff.job_lease', 'SELECT,INSERT,UPDATE,DELETE')
          and not has_table_privilege('anon', 'dynastyff.job_lease', 'SELECT')
          and not has_table_privilege('authenticated', 'dynastyff.job_lease', 'SELECT'),
          'dynastyff_app can use job_lease; anon and authenticated cannot');
select ok(exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
                   where r.rolname = 'dynastyff_app' and 'idle_in_transaction_session_timeout=90s' = any (s.setconfig)),
          'dynastyff_app sets idle_in_transaction_session_timeout to 90s');

-- Queue sequences (20261202001200): dynastyff_app reaches only its two queues' msg_id sequences. The probe queue exists only in
-- this transaction, so the check covers a queue created after the grants.
select pgmq.create('dynastyff_probe');
select ok(has_sequence_privilege('dynastyff_app', 'pgmq.q_dynastyff_sync_msg_id_seq', 'USAGE')
          and has_sequence_privilege('dynastyff_app', 'pgmq.q_dynastyff_values_msg_id_seq', 'USAGE')
          and not has_sequence_privilege('dynastyff_app', 'pgmq.q_dynastyff_probe_msg_id_seq', 'USAGE'),
          'dynastyff_app has USAGE on its two queues'' sequences and not on another queue''s sequence');
select ok(not has_sequence_privilege('dynastyff_app', 'pgmq.q_dynastyff_probe_msg_id_seq', 'SELECT'),
          'dynastyff_app cannot read another queue''s sequence');
select pgmq.drop_queue('dynastyff_probe');

select * from finish();
rollback;
