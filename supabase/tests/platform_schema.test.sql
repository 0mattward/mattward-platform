-- Platform invariants (SPEC D3, D14, D15). Run with: npx supabase test db
begin;
select plan(35);

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r','p','v','m','f')), 0, 'public has no relations');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname <> 'delete_own_account'
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')), 0,
          'public holds no functions besides delete_own_account (and extension functions)');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('todaily','public') and p.proconfig is null
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')), 0,
          'every todaily/public function sets search_path');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'todaily' and p.prosrc ~* '\mpublic\.'), 0, 'no todaily function body references public.');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname in ('todaily','dynastyff','core') and c.relkind in ('r','p') and not c.relrowsecurity), 0,
          'RLS enabled on every app table');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
           where n.nspname = 'todaily' and c.relkind in ('r','p') and a.grantee = 'anon'::regrole), 0, 'anon has no table grants in todaily');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
           where n.nspname = 'todaily' and c.relkind in ('r','p') and a.grantee = 'authenticated'::regrole
             and a.privilege_type <> 'SELECT'), 0, 'authenticated only has SELECT on todaily tables');

select ok(has_schema_privilege('anon', 'todaily', 'USAGE') and has_schema_privilege('authenticated', 'todaily', 'USAGE'), 'todaily usable by Data API roles');
select ok(not has_schema_privilege('anon', 'dynastyff', 'USAGE') and not has_schema_privilege('authenticated', 'dynastyff', 'USAGE'), 'dynastyff not usable by anon/authenticated');
select ok(not has_schema_privilege('anon', 'core', 'USAGE') and not has_schema_privilege('authenticated', 'core', 'USAGE'), 'core not usable by anon/authenticated');

select ok(has_function_privilege('authenticated', 'public.delete_own_account()', 'EXECUTE'), 'authenticated can execute delete_own_account');
select ok(not has_function_privilege('anon', 'public.delete_own_account()', 'EXECUTE'), 'anon cannot execute delete_own_account');

select is((select count(*)::int from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'todaily' and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'), 1,
          'todaily.profiles references auth.users on delete cascade');

-- delete_own_account removes the caller and cascades todaily rows.
insert into auth.users (id, aud, role, email) values ('99999999-9999-4999-8999-999999999999', 'authenticated', 'authenticated', 'pgtap@example.test');
insert into todaily.profiles (id, username, display_name) values ('99999999-9999-4999-8999-999999999999', 'pgtap', 'pgTAP');
set local role authenticated;
select set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', true);
select public.delete_own_account();
reset role;
select is((select (select count(*) from auth.users where id = '99999999-9999-4999-8999-999999999999')
                + (select count(*) from todaily.profiles where id = '99999999-9999-4999-8999-999999999999'))::int, 0,
          'delete_own_account deletes the caller and cascades to todaily.profiles');

-- dynastyff invariants (SPEC D3, D14, D15; PLAYBOOK T2.1). Server role only; no Data API exposure.
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and c.relkind = 'r' and c.relrowsecurity),
          (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and c.relkind = 'r'),
          'RLS enabled on every dynastyff table');

select ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and c.relkind = 'r') >= 47, 'dynastyff holds all 47 tables (45 TradeViewer tables and the rate_events and ra_usage additions)');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, aclexplode(c.relacl) a
           where n.nspname = 'dynastyff' and c.relkind in ('r','S','v')
             and (a.grantee in (select oid from pg_roles where rolname in ('anon','authenticated')) or a.grantee = 0)), 0,
          'no anon, authenticated or PUBLIC grants on any dynastyff relation');

select ok(not has_schema_privilege('anon', 'pgmq', 'USAGE') and not has_schema_privilege('authenticated', 'pgmq', 'USAGE')
          and not has_function_privilege('anon', 'pgmq.send(text,jsonb)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'pgmq.send(text,jsonb)', 'EXECUTE'),
          'anon and authenticated cannot use the pgmq schema or its functions');

select ok(has_schema_privilege('dynastyff_app', 'dynastyff', 'USAGE'), 'dynastyff_app can use schema dynastyff');

select is((select count(*)::int from pg_tables t
           where t.schemaname = 'dynastyff'
             and not (has_table_privilege('dynastyff_app', format('%I.%I', t.schemaname, t.tablename), 'SELECT')
                  and has_table_privilege('dynastyff_app', format('%I.%I', t.schemaname, t.tablename), 'INSERT')
                  and has_table_privilege('dynastyff_app', format('%I.%I', t.schemaname, t.tablename), 'UPDATE')
                  and has_table_privilege('dynastyff_app', format('%I.%I', t.schemaname, t.tablename), 'DELETE'))), 0,
          'dynastyff_app has SELECT, INSERT, UPDATE, DELETE on every dynastyff table');

select ok(has_table_privilege('dynastyff_app', 'dynastyff.usage_events_v', 'SELECT'), 'dynastyff_app can read the usage_events_v view');

select is((select count(*)::int from pg_tables t
           where t.schemaname = 'dynastyff'
             and not exists (select 1 from pg_policies p where p.schemaname = 'dynastyff' and p.tablename = t.tablename
                               and p.roles = array['dynastyff_app']::name[])), 0,
          'every dynastyff table has the dynastyff_app policy');

select is((select count(*)::int from pg_policies where schemaname = 'dynastyff' and not (roles = array['dynastyff_app']::name[])), 0,
          'no dynastyff policy applies to any role other than dynastyff_app');

select is((select count(*)::int from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'c'), 8,
          'eight account keys reference auth.users on delete cascade');

select is((select count(*)::int from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and k.contype = 'f' and k.confrelid = 'auth.users'::regclass and k.confdeltype = 'n'), 1,
          'sync_runs.user_id references auth.users on delete set null');

select is((select count(*)::int from pgmq.meta where queue_name in ('dynastyff_sync', 'dynastyff_values')), 2,
          'both dynastyff queues exist');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
           aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           where n.nspname = 'pgmq' and a.grantee = 0 and a.privilege_type = 'EXECUTE'), 0,
          'PUBLIC has no EXECUTE on pgmq functions');

select ok(exists (select 1 from pg_attribute a where a.attrelid = 'dynastyff.transaction_players'::regclass
                    and a.attname = 'seq' and a.attidentity = 'd'),
          'transaction_players.seq is a generated-by-default identity (SQLite rowid order)');

select is((select count(*)::int from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'dynastyff' and k.contype = 'f' and k.confdeltype = 'c'
             and k.confrelid in ('dynastyff.transactions'::regclass, 'dynastyff.trade_values'::regclass)), 7,
          'seven transaction child foreign keys cascade on delete');

-- dynastyff_app can run DML. The migration role is not a member with SET, so grant it for this transaction only.
grant dynastyff_app to current_user with set true;
insert into auth.users (id, aud, role, email) values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'authenticated', 'authenticated', 'pgtap2@example.test');
set local role dynastyff_app;
insert into dynastyff.feedback (user_id, message, created_at) values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'pgtap', 1);
update dynastyff.feedback set page = 'x' where user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
select set_config('t21.feedback_updated', (select count(*)::text from dynastyff.feedback where user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' and page = 'x'), true);
delete from dynastyff.feedback where user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
select set_config('t21.feedback_left', (select count(*)::text from dynastyff.feedback where user_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'), true);
select set_config('t21.msg_id', (select pgmq.send('dynastyff_sync', '{"k":"pgtap"}'::jsonb)::text), true);
select set_config('t21.read', (select count(*)::text from pgmq.read('dynastyff_sync', 30, 100) where msg_id = current_setting('t21.msg_id')::bigint), true);
select set_config('t21.deleted', (select pgmq.delete('dynastyff_sync', current_setting('t21.msg_id')::bigint)::text), true);
select set_config('t21.msg2', (select pgmq.send('dynastyff_sync', '{"k":"pgtap2"}'::jsonb)::text), true);
select set_config('t21.vt', (select count(*)::text from pgmq.set_vt('dynastyff_sync', current_setting('t21.msg2')::bigint, 30)), true);
select set_config('t21.archived', (select pgmq.archive('dynastyff_sync', current_setting('t21.msg2')::bigint)::text), true);
reset role;

select is(current_setting('t21.feedback_updated'), '1', 'dynastyff_app inserts and updates dynastyff rows');
select is(current_setting('t21.feedback_left'), '0', 'dynastyff_app deletes dynastyff rows');
select is(current_setting('t21.read'), '1', 'dynastyff_app sends and reads pgmq messages');
select ok(current_setting('t21.deleted') = 'true', 'dynastyff_app deletes pgmq messages');
select ok(current_setting('t21.vt') = '1' and current_setting('t21.archived') = 'true',
          'dynastyff_app sets visibility timeouts and archives pgmq messages');

select ok(exists (select 1 from pg_db_role_setting s where s.setrole = 'dynastyff_app'::regrole
                    and 'search_path=dynastyff, public, extensions' = any(s.setconfig)),
          'dynastyff_app has search_path dynastyff, public, extensions');

select * from finish();
rollback;
