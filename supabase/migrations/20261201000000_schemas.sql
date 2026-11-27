-- Platform schemas (SPEC D3). One Postgres schema per app; public holds only shared RPCs.
--   todaily    : exposed to the Data API (supabase-js + RLS from the browser).
--   dynastyff  : NOT exposed and no grants to anon/authenticated. Server-only role, added in Phase 2.
--   core       : reserved for future shared tables, empty for now.

create schema if not exists todaily;
create schema if not exists dynastyff;
create schema if not exists core;

-- Data API roles may reach todaily. Nothing else.
grant usage on schema todaily to anon, authenticated, service_role;

-- Dynastyff and core: the server-side role only. Nothing for anon/authenticated.
grant usage on schema core to service_role;

-- New objects created by the migration role in todaily. service_role gets the defaults Supabase gives public.
-- anon and authenticated get nothing by default, as todaily's migrations already required on public: every grant is explicit.
alter default privileges for role postgres in schema todaily grant all on tables to service_role;
alter default privileges for role postgres in schema todaily grant all on sequences to service_role;
alter default privileges for role postgres in schema todaily grant all on functions to service_role;
alter default privileges for role postgres in schema todaily revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema todaily revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema todaily revoke execute on functions from public, anon, authenticated;
