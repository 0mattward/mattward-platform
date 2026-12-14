-- cfb27: fill player_index.record one time (CFB27 repo docs/players.md "Last record of each player").
-- This is a separate migration, so the lock of the add column is released before the fill.

-- One-time fill from the stored rosters team rows. The row with the greatest period gives the record.
-- A coach has player_key 0 and gets no row.
with players as (
  select
    (p->>'player_key')::bigint as player_key,
    coalesce((p->>'team_key')::bigint, substring(s.scope from 6)::bigint) as team_key,
    s.season,
    s.period_id,
    p as record
  from cfb27.snapshots s
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(s.payload->'data') = 'array' then s.payload->'data' else '[]'::jsonb end
  ) p
  where s.endpoint = 'rosters'
    and s.scope like 'team=%'
    and s.status = 'ok'
    and coalesce((p->>'player_key')::bigint, 0) <> 0
),
newest as (
  select distinct on (player_key, team_key, season) player_key, team_key, season, record
  from players
  order by player_key, team_key, season, period_id desc
)
update cfb27.player_index i
set record = n.record
from newest n
where i.player_key = n.player_key and i.team_key = n.team_key and i.season = n.season;
