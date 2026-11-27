-- dynastyff job queues (SPEC D9, §6; PLAYBOOK T2.3). pgmq 1.5.x installs into schema pgmq.
-- pgmq's functions run as the caller (SECURITY INVOKER), so dynastyff_app needs EXECUTE on the functions it calls and
-- DML on each queue's tables and identity sequences. Queues created later need the same grants (see the pgTAP test).

create extension if not exists pgmq;

do $$
begin
  if not exists (select 1 from pgmq.meta where queue_name = 'dynastyff_sync') then
    perform pgmq.create('dynastyff_sync');
  end if;
  if not exists (select 1 from pgmq.meta where queue_name = 'dynastyff_values') then
    perform pgmq.create('dynastyff_values');
  end if;
end
$$;

-- Queue tables and functions are owned by the migration role; nothing is granted to anon, authenticated or public.
-- All pgmq functions, not only the ones TradeViewer calls: pgmq.send and friends call internal overloads (verified as
-- dynastyff_app: "permission denied for function send" without it).
revoke all on schema pgmq from public, anon, authenticated;
grant usage on schema pgmq to dynastyff_app;
grant execute on all functions in schema pgmq to dynastyff_app;

grant select on pgmq.meta to dynastyff_app;
grant select, insert, update, delete on pgmq.q_dynastyff_sync, pgmq.a_dynastyff_sync,
  pgmq.q_dynastyff_values, pgmq.a_dynastyff_values to dynastyff_app;
grant usage, select on all sequences in schema pgmq to dynastyff_app;
