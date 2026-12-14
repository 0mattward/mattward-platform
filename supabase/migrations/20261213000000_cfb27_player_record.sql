-- cfb27: the last record of each player (CFB27 repo docs/players.md "Last record of each player").
-- `record` holds the full /rosters player object from the newest read of the player, team and season.
-- A CPU team keeps one roster row for each season. A player who left during the season is not on that row.
-- The sync sets the column with the player_index upsert. The roster prune does not touch it.

alter table cfb27.player_index add column record jsonb;
