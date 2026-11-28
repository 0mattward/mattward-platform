-- dynastyff job lease (SPEC §6; PLAYBOOK T2.3, tick redesign after the T2.7 review). The job tick is the only runner of the
-- queues; one lease row says who runs it. The tick acquires it with one statement (insert ... on conflict ... where expired),
-- renews it before each message and deletes it at the end. Nothing holds a transaction or a reserved connection for the run,
-- so handlers on other connections are never blocked by the tick (no advisory lock, no session state: safe through the
-- transaction pooler). The lease lasts 70 s, longer than the tick's maxDuration (60 s): a tick that dies releases it by expiry.

create table dynastyff.job_lease (
  name       text primary key,
  holder     text not null,
  expires_at timestamptz not null
);

alter table dynastyff.job_lease enable row level security;

-- The server role gets its own policy and grants, like every dynastyff table (20261202000100). anon and authenticated get
-- nothing.
grant select, insert, update, delete on dynastyff.job_lease to dynastyff_app;
revoke all on dynastyff.job_lease from public, anon, authenticated;
create policy dynastyff_app_all on dynastyff.job_lease for all to dynastyff_app using (true) with check (true);

-- A tick that stalls inside an open transaction (a bug, or a connection left idle in a transaction) is ended by the server
-- after 90 s instead of holding its locks for good. The tick itself holds no transaction across a message (src/lib/jobs/tick.ts).
alter role dynastyff_app set idle_in_transaction_session_timeout = '90s';
