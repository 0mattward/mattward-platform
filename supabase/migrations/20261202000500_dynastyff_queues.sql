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
-- pgmq grants EXECUTE on its functions to PUBLIC by default; remove it so only the roles granted below can call them.
revoke all on schema pgmq from public, anon, authenticated;
revoke execute on all functions in schema pgmq from public;
grant usage on schema pgmq to dynastyff_app;
-- Narrowed to the queue API TradeViewer calls (send, send_batch, read, delete, archive, set_vt, metrics: every overload)
-- plus format_table_name, the only helper those bodies call (closure taken from the pgmq 1.5.x function bodies:
-- read_with_poll, pop and metrics_all are not reached). Not granted: pgmq.create and the other admin functions. A pgmq
-- upgrade that adds an overload the queue API calls needs a grant here (the pgTAP test catches it).
grant execute on function
  pgmq.send(text, jsonb), pgmq.send(text, jsonb, integer), pgmq.send(text, jsonb, timestamptz),
  pgmq.send(text, jsonb, jsonb), pgmq.send(text, jsonb, jsonb, integer), pgmq.send(text, jsonb, jsonb, timestamptz),
  pgmq.send_batch(text, jsonb[]), pgmq.send_batch(text, jsonb[], integer), pgmq.send_batch(text, jsonb[], timestamptz),
  pgmq.send_batch(text, jsonb[], jsonb[]), pgmq.send_batch(text, jsonb[], jsonb[], integer),
  pgmq.send_batch(text, jsonb[], jsonb[], timestamptz),
  pgmq.read(text, integer, integer, jsonb),
  pgmq.delete(text, bigint), pgmq.delete(text, bigint[]),
  pgmq.archive(text, bigint), pgmq.archive(text, bigint[]),
  pgmq.set_vt(text, bigint, integer),
  pgmq.metrics(text),
  pgmq.format_table_name(text, text)
  to dynastyff_app;

grant select on pgmq.meta to dynastyff_app;
grant select, insert, update, delete on pgmq.q_dynastyff_sync, pgmq.a_dynastyff_sync,
  pgmq.q_dynastyff_values, pgmq.a_dynastyff_values to dynastyff_app;
-- Only the queues' msg_id sequences (BIGSERIAL of pgmq.q_<queue>), not every sequence in the pgmq schema.
grant usage, select on sequence pgmq.q_dynastyff_sync_msg_id_seq, pgmq.q_dynastyff_values_msg_id_seq to dynastyff_app;
