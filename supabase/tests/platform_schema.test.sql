-- Platform invariants (SPEC D3, D14, D15). Run with: npx supabase test db
begin;
select plan(14);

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

select * from finish();
rollback;
