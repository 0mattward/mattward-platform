-- dynastyff server role (SPEC D15): TradeViewer connects as dynastyff_app with postgres.js through the transaction pooler.
-- The schema is not exposed to the Data API. Nothing is granted to anon, authenticated or public.
--
-- RLS is enabled on every table (20261202000000). With RLS on and no policy, a non-owner role sees no rows and cannot write,
-- and the local/hosted migration role is not a superuser, so it cannot grant BYPASSRLS. dynastyff_app therefore gets one
-- permissive policy per table, TO dynastyff_app only. anon and authenticated still have no grants and no policies.
-- Any table added to dynastyff later needs its own policy for dynastyff_app (see the pgTAP test).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'dynastyff_app') then
    create role dynastyff_app nologin;
  end if;
end
$$;

-- Search path for every session of the role (TradeViewer uses unqualified names in its SQL).
alter role dynastyff_app set search_path = dynastyff, public, extensions;

-- Schema and object privileges.
grant usage on schema dynastyff to dynastyff_app;
grant select, insert, update, delete on all tables in schema dynastyff to dynastyff_app;
grant usage, select on all sequences in schema dynastyff to dynastyff_app;

-- Objects created later by the migration role inherit the same privileges.
alter default privileges for role postgres in schema dynastyff
  grant select, insert, update, delete on tables to dynastyff_app;
alter default privileges for role postgres in schema dynastyff
  grant usage, select on sequences to dynastyff_app;

-- No Data API roles and no PUBLIC: revoke the explicit grants and the defaults.
revoke all on schema dynastyff from public, anon, authenticated;
revoke all on all tables in schema dynastyff from public, anon, authenticated;
revoke all on all sequences in schema dynastyff from public, anon, authenticated;
alter default privileges for role postgres in schema dynastyff revoke all on tables from public, anon, authenticated;
alter default privileges for role postgres in schema dynastyff revoke all on sequences from public, anon, authenticated;

-- One permissive policy per existing table, for dynastyff_app only (see the header).
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'dynastyff' loop
    execute format(
      'create policy dynastyff_app_all on dynastyff.%I for all to dynastyff_app using (true) with check (true)',
      t.tablename
    );
  end loop;
end
$$;

-- Read double precision values back with every digit (SQLite REAL parity). Set on the role, not as a connection
-- startup parameter, so it also applies through the Supavisor pooler. The server default here is 0 (15 digits).
alter role dynastyff_app set extra_float_digits = 3;
