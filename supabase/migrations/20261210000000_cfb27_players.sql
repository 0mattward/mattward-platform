-- cfb27: the players table (CFB27 repo docs/players.md, "All players page").
-- One row for each player on a current roster. The all-players page filters, sorts and pages this table.
-- The roster snapshots stay the source. Each sync round compares the table with the newest roster snapshots and writes
-- only the rows that changed. So the table can be emptied at any time: the next sync round fills it again.

create table cfb27.players (
  player_key   bigint primary key,
  team_key     bigint not null,
  first_name   text not null,
  last_name    text not null,
  jersey       int,
  position     text not null,
  archetype    text,
  overall      int not null,
  class_year   text,
  redshirt     text,
  dev_trait    text,
  height       int,
  weight       int,
  hometown     text,
  nil          int,
  injured      boolean not null default false,
  weeks_out    int,
  ratings      jsonb not null default '{}',
  updated_at   timestamptz not null default now()
);

-- The first sort of the page (best first), for all positions and for one position.
create index players_overall on cfb27.players (overall desc, player_key);
create index players_position on cfb27.players (position, overall desc, player_key);
create index players_team on cfb27.players (team_key);

alter table cfb27.players enable row level security;

-- Default privileges (20261203000100) grant the tables to cfb27_app. Each new table needs its policy.
create policy cfb27_app_all on cfb27.players for all to cfb27_app using (true) with check (true);
