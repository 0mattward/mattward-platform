-- cfb27: tables for the CFB27 dynasty league site (SPEC D3, D15; CFB27 repo docs/PLAN.md 3.2).
-- The site copies Dynasty API responses as jsonb snapshots. Pages read the snapshots; they do not call the API.
-- Grants, RLS policies and the app role live in 20261203000100_cfb27_role.sql.
--   * payload columns use lz4 compression (PLAN A16).
--   * snapshots: a row is 'ok' with a payload, or 'empty' / 'locked' without one (check below).
--   * admins holds lower-case emails and has no foreign key to auth.users (PLAN A8).

create schema if not exists cfb27;

-- ---------------------------------------------------------------------------
-- Raw API snapshots

create table cfb27.snapshots (
  endpoint     text not null,
  scope        text not null default '',
  season       int not null default 0,
  period_id    int not null default 0,
  status       text not null check (status in ('ok','empty','locked')),
  data_version int,
  etag         text,
  payload      jsonb compression lz4,
  fetched_at   timestamptz not null default now(),
  primary key (endpoint, scope, season, period_id),
  check ((status = 'ok') = (payload is not null))
);

create table cfb27.box_scores (
  game_key   bigint not null,
  season     int not null,
  status     text not null check (status in ('ok','none','locked','error')),
  attempts   int not null default 0,
  payload    jsonb compression lz4,
  fetched_at timestamptz not null default now(),
  primary key (game_key, season)
);

-- ---------------------------------------------------------------------------
-- Sync settings and state (one row each)

create table cfb27.sync_settings (
  id                  int primary key default 1 check (id = 1),
  enabled             boolean not null default false,
  api_plan            text not null default 'free' check (api_plan in ('free','league','pro')),
  interval_minutes    int not null default 10 check (interval_minutes between 1 and 1440),
  rate_limit_per_min  int not null default 120 check (rate_limit_per_min between 1 and 1000),
  box_score_budget    int not null default 20 check (box_score_budget between 0 and 500),
  endpoint_overrides  jsonb not null default '{}'::jsonb,
  updated_at          timestamptz not null default now()
);

create table cfb27.sync_state (
  id                  int primary key default 1 check (id = 1),
  last_league_etag    text,
  data_version        int,
  current_season      int,
  current_period_id   int,
  next_due_at         timestamptz not null default now(),
  pending             text[] not null default '{}',
  failed              text[] not null default '{}',
  backfill_period_id  int,
  last_manual_at      timestamptz,
  updated_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Lease, run log, admins

-- One row per lease name. The tick takes it with one insert ... on conflict statement (ADR 0003).
create table cfb27.sync_lease (
  name       text primary key,
  holder     text not null,
  expires_at timestamptz not null
);

create table cfb27.sync_runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  trigger     text not null check (trigger in ('cron','manual','backfill')),
  status      text not null check (status in ('running','ok','partial','error','skipped')),
  requests    int not null default 0,
  detail      jsonb not null default '{}'::jsonb,
  error       text
);
create index idx_sync_runs_started on cfb27.sync_runs (started_at desc);

-- Admins are checked by the verified email claim (PLAN A8). The first admin is added by hand later.
create table cfb27.admins (
  email    text primary key check (email = lower(email) and position('@' in email) > 1),
  added_by text,
  added_at timestamptz not null default now()
);

-- Default rows. The checks above keep each singleton table to id 1.
insert into cfb27.sync_settings (id) values (1);
insert into cfb27.sync_state (id) values (1);

-- ---------------------------------------------------------------------------
-- RLS on every table. Policies for cfb27_app come in 20261203000100_cfb27_role.sql.

alter table cfb27.snapshots     enable row level security;
alter table cfb27.box_scores    enable row level security;
alter table cfb27.sync_settings enable row level security;
alter table cfb27.sync_state    enable row level security;
alter table cfb27.sync_lease    enable row level security;
alter table cfb27.sync_runs     enable row level security;
alter table cfb27.admins        enable row level security;
