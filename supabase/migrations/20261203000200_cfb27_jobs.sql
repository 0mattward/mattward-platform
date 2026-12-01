-- cfb27 background job (PLAN A6, ADR 0003). pg_cron calls cfb27.tick_request() every minute; that function POSTs the
-- site's tick route through pg_net. The URL and the cron secret live in Supabase Vault (names cfb27_tick_url and
-- cfb27_cron_secret, set by hand per environment). No secret appears here.

-- Hosted Supabase provides these; the local image needs them created. supabase_vault must exist before the function below.
create extension if not exists supabase_vault;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Does nothing until both Vault secrets exist, so the job can be scheduled before the URL or secret is set.
-- security definer: the cron job runs as postgres, but the function also needs to read vault.decrypted_secrets.
create or replace function cfb27.tick_request()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select ds.decrypted_secret into v_url
    from vault.decrypted_secrets ds
   where ds.name = 'cfb27_tick_url';
  select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
   where ds.name = 'cfb27_cron_secret';

  if v_url is null or v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_secret,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end;
$$;

-- Only the cron job (postgres) calls it. Nothing for PUBLIC, anon or authenticated.
revoke all on function cfb27.tick_request() from public, anon, authenticated;

-- pg_cron 1.5+ upserts by job name, so re-running this migration keeps a single job.
select cron.schedule('cfb27-tick', '* * * * *', $$select cfb27.tick_request()$$);
