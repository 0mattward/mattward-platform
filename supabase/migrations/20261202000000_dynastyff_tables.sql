-- dynastyff: TradeViewer's tables on Postgres (SPEC D3, D14, D15; PLAYBOOK T2.1).
-- Source of truth for shapes: TradeViewer src/lib/db/schemaSql.ts + migrate* in src/lib/db/index.ts (final shape after all
-- migrations). Type map and decisions: docs/research/dynastyff-schema-map.md.
--   * ms timestamps and row ids are bigint; small domain integers (season, week, round, roster ids) are integer;
--     0/1 flags are smallint; REAL is double precision; TEXT is text.
--   * raw_json is jsonb because weeks.ts queries inside it; every other JSON column stays text (byte-identical round trips).
--   * Account keys (the 9 REMAP_TARGETS columns) are uuid references auth.users(id). sync_runs.user_id sets null on delete;
--     the rest cascade (D14). Rows whose key is '' must be dropped by the loader (T2.5).
--   * No SQLite foreign keys existed, so none are added between app tables.
-- Grants, RLS policies and the app role live in 20261202000100_dynastyff_role.sql.
--   * Transaction children (transaction_teams/players/picks/faab, trade_values, trade_value_sides, move_values) reference
--     their parent with ON DELETE CASCADE. Decision per table: docs/research/dynastyff-schema-map.md ("Foreign keys").

-- FKs to auth.users take a lock on the referenced table: fail fast on the live project instead of queueing behind traffic.
set lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Leagues, rosters, franchises, players, meta

create table dynastyff.leagues (
  league_id          text primary key,
  root_league_id     text not null,
  previous_league_id text,
  season             integer not null,
  name               text not null,
  avatar             text,
  status             text,
  total_rosters      integer,
  settings_json      text,
  synced_at          bigint
);
create index idx_leagues_root on dynastyff.leagues (root_league_id, season);

create table dynastyff.season_teams (
  league_id          text not null,
  roster_id          integer not null,
  owner_id           text,
  owner_display_name text,
  team_name          text,
  avatar             text,
  owner_inferred     text,
  primary key (league_id, roster_id)
);

create table dynastyff.franchises (
  root_league_id            text not null,
  roster_id                 integer not null,
  latest_team_name          text,
  latest_owner_display_name text,
  primary key (root_league_id, roster_id)
);

create table dynastyff.players (
  player_id  text primary key,
  full_name  text not null,
  position   text,
  nfl_team   text,
  years_exp  integer,
  updated_at bigint not null
);
-- SQLite: full_name COLLATE NOCASE. Postgres: an expression index on lower(full_name); queries must compare lower(full_name).
create index idx_players_name on dynastyff.players (lower(full_name));

create table dynastyff.meta (
  key   text primary key,
  value text
);

-- ---------------------------------------------------------------------------
-- Transactions (trades, waiver and free-agent moves) and their parts

create table dynastyff.transactions (
  transaction_id    text primary key,
  root_league_id    text not null,
  league_id         text not null,
  season            integer not null,
  week              integer not null,
  type              text not null check (type in ('trade','waiver','free_agent')),
  created_at        bigint not null,
  status_updated_at bigint,
  creator_id        text,
  waiver_bid        integer,
  reversed_by       text,
  reverses          text,
  is_ignored        smallint not null default 0,
  raw_json          jsonb not null,
  custom_user_id    uuid references auth.users (id) on delete cascade
);
create index idx_tx_root_type_time on dynastyff.transactions (root_league_id, type, created_at);
create index idx_tx_league_week on dynastyff.transactions (league_id, week);
create index idx_transactions_custom_user on dynastyff.transactions (custom_user_id) where custom_user_id is not null;

-- Children of transactions: cascade on delete (the SQLite copy has 0 orphans in every child table). The port upserts
-- transactions with ON CONFLICT DO UPDATE, never delete+insert, so a resync cannot cascade-delete children.
create table dynastyff.transaction_teams (
  transaction_id text not null references dynastyff.transactions (transaction_id) on delete cascade,
  roster_id      integer not null,
  primary key (transaction_id, roster_id)
);
create index idx_txteams_roster on dynastyff.transaction_teams (roster_id);

-- seq: SQLite rowid order. TradeViewer reads these rows ORDER BY rowid (queries.ts:276, analysis/load.ts:178,
-- values/compute.ts:66,158, values/realCompute.ts:115, logic/reversals.ts:137 has no ORDER BY and relies on rowid).
-- The loader copies rowid into seq; INSERT OR REPLACE becomes ON CONFLICT ... DO UPDATE SET seq = nextval(...) so a
-- replaced row moves to the end, as it did in SQLite. Map doc: "transaction_players rowid order".
create table dynastyff.transaction_players (
  transaction_id text not null references dynastyff.transactions (transaction_id) on delete cascade,
  player_id      text not null,
  roster_id      integer not null,
  action         text not null check (action in ('add','drop')),
  seq            bigint generated by default as identity,
  primary key (transaction_id, player_id, action)
);
create index idx_txplayers_player on dynastyff.transaction_players (player_id);
create index idx_txplayers_tx_seq on dynastyff.transaction_players (transaction_id, seq);

create table dynastyff.transaction_picks (
  id                       bigint generated by default as identity primary key,
  transaction_id           text not null references dynastyff.transactions (transaction_id) on delete cascade,
  pick_season              integer not null,
  round                    integer not null,
  original_roster_id       integer not null,
  previous_owner_roster_id integer not null,
  new_owner_roster_id      integer not null,
  unique (transaction_id, pick_season, round, original_roster_id)
);

create table dynastyff.transaction_faab (
  id                 bigint generated by default as identity primary key,
  transaction_id     text not null references dynastyff.transactions (transaction_id) on delete cascade,
  sender_roster_id   integer not null,
  receiver_roster_id integer not null,
  amount             integer not null,
  unique (transaction_id, sender_roster_id, receiver_roster_id, amount)
);

-- ---------------------------------------------------------------------------
-- Drafts

create table dynastyff.drafts (
  draft_id            text primary key,
  root_league_id      text not null,
  league_id           text not null,
  season              integer not null,
  type                text not null,
  status              text not null,
  rounds              integer not null,
  slot_to_roster_json text,
  draft_order_json    text,
  start_time          bigint,
  last_picked         bigint
);

create table dynastyff.draft_picks_made (
  draft_id        text not null,
  pick_no         integer not null,
  round           integer not null,
  draft_slot      integer not null,
  roster_id       integer,
  player_id       text,
  picked_by       text,
  player_name     text,
  player_position text,
  primary key (draft_id, pick_no)
);

-- ---------------------------------------------------------------------------
-- Sync runs (resumable state for T2.3b: phase and cursor)

create table dynastyff.sync_runs (
  id              bigint generated by default as identity primary key,
  root_league_id  text,
  input_league_id text not null,
  started_at      bigint not null,
  finished_at     bigint,
  status          text not null check (status in ('running','complete','error')),
  progress_json   text,
  error           text,
  user_id         uuid references auth.users (id) on delete set null,
  phase           text,
  cursor          jsonb
);
create index idx_sync_runs_user on dynastyff.sync_runs (user_id);

create table dynastyff.sync_run_watchers (
  run_id  bigint not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  primary key (run_id, user_id)
);
create index idx_sync_run_watchers_user on dynastyff.sync_run_watchers (user_id);

-- ---------------------------------------------------------------------------
-- Accounts, per-account settings and limits

create table dynastyff.user_leagues (
  user_id        uuid not null references auth.users (id) on delete cascade,
  root_league_id text not null,
  added_at       bigint not null,
  primary key (user_id, root_league_id)
);
create index idx_user_leagues_root on dynastyff.user_leagues (root_league_id);

create table dynastyff.user_league_settings (
  user_id               uuid not null references auth.users (id) on delete cascade,
  root_league_id        text not null,
  excluded_seasons_json text not null default '[]',
  start_date            text,
  updated_at            bigint not null,
  primary key (user_id, root_league_id)
);

create table dynastyff.sync_stamps (
  root_league_id text primary key,
  last_sync_at   bigint not null
);

create table dynastyff.sync_stamp_leagues (
  league_id      text primary key,
  root_league_id text not null
);

create table dynastyff.user_sync_log (
  user_id    uuid not null references auth.users (id) on delete cascade,
  started_at bigint not null
);
create index idx_user_sync_log_user on dynastyff.user_sync_log (user_id, started_at);

create table dynastyff.user_custom_trade_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  at      bigint not null
);
create index idx_user_custom_trade_log_user on dynastyff.user_custom_trade_log (user_id, at);

-- Phase 2 addition: rate-limit events (T2.4). Columns as specified in PLAYBOOK T2.4.
create table dynastyff.rate_events (
  bucket text not null,
  at     bigint not null
);
create index idx_rate_events_bucket on dynastyff.rate_events (bucket, at);

-- Phase 2 addition: RosterAudit daily request count (T2.3c). At most 5000 per day.
create table dynastyff.ra_usage (
  day   date primary key,
  count integer not null default 0
);

-- ---------------------------------------------------------------------------
-- Sign-up log, feedback, usage events (final shape; the SQLite copy predates them)

create table dynastyff.signup_log (
  id bigint generated by default as identity primary key,
  at bigint not null
);
create index idx_signup_log_at on dynastyff.signup_log (at);

create table dynastyff.feedback (
  id         bigint generated by default as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  email      text,
  message    text not null,
  page       text,
  created_at bigint not null
);
create index idx_feedback_user on dynastyff.feedback (user_id, created_at);

create table dynastyff.usage_events (
  id             bigint generated by default as identity primary key,
  at             bigint not null,
  user_id        uuid not null references auth.users (id) on delete cascade,
  kind           smallint not null,
  route          text not null,
  root_league_id text,
  ref            text,
  query          text
);
create index idx_usage_events_at on dynastyff.usage_events (at);
create index idx_usage_events_user on dynastyff.usage_events (user_id, at);

-- SQLite datetime(at / 1000, 'unixepoch') truncates to whole seconds: integer division, then UTC text 'YYYY-MM-DD HH24:MI:SS'.
create view dynastyff.usage_events_v with (security_invoker = true) as
  select id,
         to_char(to_timestamp(at / 1000) at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') as at_utc,
         user_id,
         case kind when 1 then 'view' else 'filter' end as kind,
         route, root_league_id, ref, query
  from dynastyff.usage_events;

-- ---------------------------------------------------------------------------
-- Trade values (FEAT-004/005/010/011/016). Score columns are integer (values are whole numbers far below 2^31).

create table dynastyff.league_formats (
  league_id             text primary key,
  roster_positions_json text not null,
  superflex             smallint not null,
  te_premium            smallint,
  bonus_rec_te          double precision
);

create table dynastyff.ra_cache (
  key        text primary key,
  json       text not null,
  fetched_at bigint not null
);

create table dynastyff.ra_value_sets (
  format_key   text primary key,
  fetched_at   bigint not null,
  player_count integer not null
);

create table dynastyff.ra_values (
  format_key text not null,
  sleeper_id text not null,
  sf         double precision,
  qb1        double precision,
  primary key (format_key, sleeper_id)
);

create table dynastyff.ra_history_fetches (
  sleeper_id text primary key,
  fetched_at bigint not null,
  last_date  text,
  stable     smallint not null default 0
);

create table dynastyff.ra_history_failures (
  sleeper_id     text primary key,
  fail_count     integer not null,
  last_failed_at bigint not null
);

create table dynastyff.ra_history (
  sleeper_id text not null,
  date       text not null,
  sf         double precision,
  qb1        double precision,
  primary key (sleeper_id, date)
);
create index idx_ra_history_date on dynastyff.ra_history (date);

-- Trade value rows of a transaction: cascade with it. The port rewrites trade_values with ON CONFLICT DO UPDATE and
-- rewrites trade_value_sides per mode (delete then insert), so nothing relies on a parent delete+insert.
create table dynastyff.trade_values (
  transaction_id  text not null references dynastyff.transactions (transaction_id) on delete cascade,
  mode            text not null check (mode in ('current','historic','real')),
  root_league_id  text not null,
  source          text not null default 'rosteraudit',
  format_key      text not null,
  snapshot_date   text,
  superflex       smallint not null,
  approximate     smallint not null,
  total_value     integer not null,
  value_diff      integer not null,
  has_values      smallint not null,
  notes_json      text,
  computed_at     bigint not null,
  primary key (transaction_id, mode)
);
create index idx_trade_values_total on dynastyff.trade_values (mode, total_value);
create index idx_trade_values_diff on dynastyff.trade_values (mode, value_diff);
create index idx_trade_values_root on dynastyff.trade_values (root_league_id, mode);

create table dynastyff.trade_value_sides (
  transaction_id  text not null,
  mode            text not null,
  roster_id       integer not null,
  total           integer not null,
  unmatched_count integer not null,
  faab_received   integer not null,
  assets_json     text not null,
  primary key (transaction_id, mode, roster_id),
  foreign key (transaction_id, mode) references dynastyff.trade_values (transaction_id, mode) on delete cascade
);

create table dynastyff.archive_versions (
  version           integer primary key,
  method            text not null,
  created_at        text not null,
  cutoff            text not null,
  covers_from       text not null,
  covers_to         text not null,
  fit_from          text,
  fit_to            text,
  pick_capture      text,
  pick_classes_json text not null,
  license           text,
  imported_at       bigint not null,
  seed_sha256       text not null
);

create table dynastyff.archive_player_values (
  version    integer not null,
  date       text not null,
  sleeper_id text not null,
  pos        text not null,
  val_sf     double precision,
  val_1qb    double precision,
  dp_sf      double precision,
  dp_1qb     double precision,
  primary key (version, sleeper_id, date)
);

create table dynastyff.archive_pick_values (
  version      integer not null,
  class_offset integer not null,
  round        integer not null,
  tier         text not null check (tier in ('early','mid','late')),
  val_sf       double precision not null,
  val_1qb      double precision not null,
  primary key (version, class_offset, round, tier)
);

create table dynastyff.archive_pick_curve (
  version integer not null,
  overall integer not null,
  val_sf  double precision not null,
  val_1qb double precision not null,
  primary key (version, overall)
);

create table dynastyff.ra_daily_values (
  date       text not null,
  format_key text not null,
  sleeper_id text not null,
  sf         double precision,
  qb1        double precision,
  primary key (date, format_key, sleeper_id)
);

create table dynastyff.ra_daily_picks (
  date    text not null,
  season  integer not null,
  round   integer not null,
  slot    text not null,
  val_sf  double precision,
  val_1qb double precision,
  primary key (date, season, round, slot)
);

create table dynastyff.ra_daily_pick_curve (
  date    text not null,
  kind    text not null check (kind in ('sf','1qb')),
  overall integer not null,
  value   double precision not null,
  primary key (date, kind, overall)
);

create table dynastyff.weekly_results (
  league_id          text not null,
  season             integer not null,
  week               integer not null,
  roster_id          integer not null,
  points_for         double precision not null,
  opponent_roster_id integer not null,
  result             text not null check (result in ('W','L','T')),
  primary key (league_id, week, roster_id)
);

create table dynastyff.move_values (
  transaction_id  text not null references dynastyff.transactions (transaction_id) on delete cascade,
  player_id       text not null,
  action          text not null check (action in ('add','drop')),
  root_league_id  text not null,
  value_then      integer,
  value_now       integer,
  delta           integer,
  flags           smallint not null default 0,
  value_real      integer,
  real_json       text,
  primary key (transaction_id, player_id, action)
);
create index idx_move_values_root on dynastyff.move_values (root_league_id);

create table dynastyff.weekly_lineups (
  league_id  text not null,
  season     integer not null,
  week       integer not null,
  roster_id  integer not null,
  player_id  text not null,
  points     double precision not null,
  started    smallint not null,
  primary key (league_id, week, roster_id, player_id)
);
create index idx_weekly_lineups_player on dynastyff.weekly_lineups (player_id, season, week);

create table dynastyff.playoff_bracket (
  league_id text not null,
  round     integer not null,
  roster_id integer not null,
  primary key (league_id, round, roster_id)
);

create table dynastyff.roster_players (
  league_id text not null,
  roster_id integer not null,
  player_id text not null,
  slot      text not null check (slot in ('active','taxi','reserve')),
  primary key (league_id, roster_id, player_id)
);

create table dynastyff.real_value_params (
  root_league_id  text not null,
  season          integer not null,
  position        text not null,
  slots           integer not null,
  replacement_ppg double precision not null,
  lambda          double precision not null,
  pool_size       integer not null,
  fallback        smallint not null,
  primary key (root_league_id, season, position)
);

-- ---------------------------------------------------------------------------
-- Account keys: the 9 user-keyed columns of TradeViewer's REMAP_TARGETS (src/lib/db/remap.ts) are the uuid
-- references above (user_leagues, user_league_settings, sync_run_watchers, sync_runs, transactions.custom_user_id,
-- feedback, usage_events, user_sync_log, user_custom_trade_log).

-- ---------------------------------------------------------------------------
-- RLS on every table. The server role (dynastyff_app, 20261202000100) gets its own policy; anon and authenticated get
-- neither grants nor policies, so they see nothing (D15).

alter table dynastyff.leagues enable row level security;
alter table dynastyff.season_teams enable row level security;
alter table dynastyff.franchises enable row level security;
alter table dynastyff.players enable row level security;
alter table dynastyff.meta enable row level security;
alter table dynastyff.transactions enable row level security;
alter table dynastyff.transaction_teams enable row level security;
alter table dynastyff.transaction_players enable row level security;
alter table dynastyff.transaction_picks enable row level security;
alter table dynastyff.transaction_faab enable row level security;
alter table dynastyff.drafts enable row level security;
alter table dynastyff.draft_picks_made enable row level security;
alter table dynastyff.sync_runs enable row level security;
alter table dynastyff.sync_run_watchers enable row level security;
alter table dynastyff.user_leagues enable row level security;
alter table dynastyff.user_league_settings enable row level security;
alter table dynastyff.sync_stamps enable row level security;
alter table dynastyff.sync_stamp_leagues enable row level security;
alter table dynastyff.user_sync_log enable row level security;
alter table dynastyff.user_custom_trade_log enable row level security;
alter table dynastyff.rate_events enable row level security;
alter table dynastyff.ra_usage enable row level security;
alter table dynastyff.signup_log enable row level security;
alter table dynastyff.feedback enable row level security;
alter table dynastyff.usage_events enable row level security;
alter table dynastyff.league_formats enable row level security;
alter table dynastyff.ra_cache enable row level security;
alter table dynastyff.ra_value_sets enable row level security;
alter table dynastyff.ra_values enable row level security;
alter table dynastyff.ra_history_fetches enable row level security;
alter table dynastyff.ra_history_failures enable row level security;
alter table dynastyff.ra_history enable row level security;
alter table dynastyff.trade_values enable row level security;
alter table dynastyff.trade_value_sides enable row level security;
alter table dynastyff.archive_versions enable row level security;
alter table dynastyff.archive_player_values enable row level security;
alter table dynastyff.archive_pick_values enable row level security;
alter table dynastyff.archive_pick_curve enable row level security;
alter table dynastyff.ra_daily_values enable row level security;
alter table dynastyff.ra_daily_picks enable row level security;
alter table dynastyff.ra_daily_pick_curve enable row level security;
alter table dynastyff.weekly_results enable row level security;
alter table dynastyff.move_values enable row level security;
alter table dynastyff.weekly_lineups enable row level security;
alter table dynastyff.playoff_bracket enable row level security;
alter table dynastyff.roster_players enable row level security;
alter table dynastyff.real_value_params enable row level security;
