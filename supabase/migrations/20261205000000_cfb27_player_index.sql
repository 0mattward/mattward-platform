-- cfb27: the player index (CFB27 repo docs/players.md).
-- One row for each player, team and season: the first and the last period with the player on that team.
-- The sync upserts the rows each time it stores a rosters team row. The roster prune does not delete them.
-- The player page uses the table to find the newest team of a player, and the team history.

create table cfb27.player_index (
  player_key      bigint not null,
  team_key        bigint not null,
  season          int not null,
  first_period_id int not null,
  last_period_id  int not null,
  first_name      text not null default '',
  last_name       text not null default '',
  position        text not null default '',
  updated_at      timestamptz not null default now(),
  primary key (player_key, team_key, season)
);

create index player_index_newest on cfb27.player_index (player_key, season desc, last_period_id desc);

alter table cfb27.player_index enable row level security;

-- Default privileges (20261203000100) grant the tables to cfb27_app. Each new table needs its policy.
create policy cfb27_app_all on cfb27.player_index for all to cfb27_app using (true) with check (true);

-- One-time fill from the stored rosters team rows. The row with the greatest period gives the names and the position.
-- A coach has player_key 0 and gets no row.
with players as (
  select
    (p->>'player_key')::bigint as player_key,
    coalesce((p->>'team_key')::bigint, substring(s.scope from 6)::bigint) as team_key,
    s.season,
    s.period_id,
    coalesce(p->>'first_name', '') as first_name,
    coalesce(p->>'last_name', '') as last_name,
    coalesce(p->>'position', '') as position
  from cfb27.snapshots s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payload->'data') = 'array' then s.payload->'data' else '[]'::jsonb end
  ) p
  where s.endpoint = 'rosters'
    and s.scope like 'team=%'
    and s.status = 'ok'
    and coalesce((p->>'player_key')::bigint, 0) <> 0
),
ranked as (
  select
    players.*,
    min(period_id) over w as first_period_id,
    max(period_id) over w as last_period_id,
    row_number() over (w order by period_id desc) as rn
  from players
  window w as (partition by player_key, team_key, season)
)
insert into cfb27.player_index
  (player_key, team_key, season, first_period_id, last_period_id, first_name, last_name, position)
select player_key, team_key, season, first_period_id, last_period_id, first_name, last_name, position
from ranked
where rn = 1;
