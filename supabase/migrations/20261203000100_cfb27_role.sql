-- cfb27 server role (PLAN A4; copies the dynastyff role pattern): the site connects as cfb27_app with postgres.js through
-- the transaction pooler. The schema is not exposed to the Data API. Nothing is granted to anon, authenticated or public.
--
-- RLS is enabled on every table (20261203000000). With RLS on and no policy, a non-owner role sees no rows and cannot write,
-- and the migration role is not a superuser, so it cannot grant BYPASSRLS. cfb27_app therefore gets one permissive policy
-- per table, TO cfb27_app only. Any table added to cfb27 later needs its own policy for cfb27_app (see the pgTAP test).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'cfb27_app') then
    create role cfb27_app nologin;
  end if;
end
$$;

-- Search path for every session of the role.
alter role cfb27_app set search_path = cfb27, public, extensions;

-- Statement and idle-transaction limits (PLAN A4). A stuck page query or a stalled sync cannot hold locks for long.
alter role cfb27_app set statement_timeout = '30s';
alter role cfb27_app set idle_in_transaction_session_timeout = '90s';

-- Schema and object privileges.
grant usage on schema cfb27 to cfb27_app;
grant select, insert, update, delete on all tables in schema cfb27 to cfb27_app;
grant usage, select on all sequences in schema cfb27 to cfb27_app;

-- Objects created later by the migration role inherit the same privileges.
alter default privileges for role postgres in schema cfb27
  grant select, insert, update, delete on tables to cfb27_app;
alter default privileges for role postgres in schema cfb27
  grant usage, select on sequences to cfb27_app;

-- No Data API roles and no PUBLIC: revoke the explicit grants and the defaults.
revoke all on schema cfb27 from public, anon, authenticated;
revoke all on all tables in schema cfb27 from public, anon, authenticated;
revoke all on all sequences in schema cfb27 from public, anon, authenticated;
alter default privileges for role postgres in schema cfb27 revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema cfb27 revoke all on sequences from public, anon, authenticated;

-- One permissive policy per existing table, for cfb27_app only (see the header).
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'cfb27' loop
    execute format(
      'create policy cfb27_app_all on cfb27.%I for all to cfb27_app using (true) with check (true)',
      t.tablename
    );
  end loop;
end
$$;
