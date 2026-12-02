-- cfb27: the season results archive (CFB27 repo ADR 0007, docs/history.md).
-- The history pages read only these tables, so the history stays when the Dynasty API key moves to the next game edition.
--   * game_editions: one row for each game edition (cfb25, cfb26, cfb27, later cfb28).
--   * season_results: one row for each fact of a finished dynasty season. source 'sync' rows come from the season close;
--     source 'manual' rows come from the admin page and the CSV import. The sync never overwrites a manual row.
--   * sync_settings.edition: the game edition of the current Dynasty API league.

create table cfb27.game_editions (
  edition      text primary key check (edition ~ '^[a-z0-9]+$'),
  label        text not null check (length(label) between 1 and 40),
  first_season int check (first_season between 1990 and 2100),
  sort         int not null default 0,
  updated_at   timestamptz not null default now()
);

insert into cfb27.game_editions (edition, label, first_season, sort) values ('cfb27', 'CFB27', 2026, 27);

create table cfb27.season_results (
  id         bigint generated always as identity primary key,
  edition    text not null references cfb27.game_editions (edition) on update cascade,
  season     int not null check (season between 1990 and 2100),
  kind       text not null check (kind in ('national_champion','conference_champion','award','all_american','final_rank','user_record')),
  title      text not null default '' check (length(title) <= 120),
  team_name  text not null default '' check (length(team_name) <= 120),
  team_key   bigint,
  person     text not null default '' check (length(person) <= 120),
  position   text check (length(position) <= 20),
  detail     jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  source     text not null check (source in ('sync','manual')),
  updated_by text,
  updated_at timestamptz not null default now()
);

-- Stops duplicate rows when the season close runs again. Empty text, not null, so the index matches.
create unique index season_results_fact_key
  on cfb27.season_results (edition, season, kind, title, team_name, person);

create index season_results_edition_season on cfb27.season_results (edition, season);

alter table cfb27.sync_settings
  add column edition text not null default 'cfb27' references cfb27.game_editions (edition) on update cascade;

alter table cfb27.game_editions  enable row level security;
alter table cfb27.season_results enable row level security;

-- Default privileges (20261203000100) grant the tables and the sequence to cfb27_app. Each new table needs its policy.
create policy cfb27_app_all on cfb27.game_editions  for all to cfb27_app using (true) with check (true);
create policy cfb27_app_all on cfb27.season_results for all to cfb27_app using (true) with check (true);
