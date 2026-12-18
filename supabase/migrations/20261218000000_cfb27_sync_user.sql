-- cfb27: the sync user (CFB27 repo docs/sync-user.md).
-- The sync user is the in-game user whose account the Dynasty API sync uses. Its team is not a User Team on the site.
-- All four columns are null when no sync user is set. The team key is required when any other column is set.

alter table cfb27.sync_settings
  add column sync_user_team_key  bigint,
  add column sync_user_team_name text check (length(sync_user_team_name) between 1 and 100),
  add column sync_user_id        bigint check (sync_user_id > 0),
  add column sync_user_name      text check (length(sync_user_name) between 1 and 100),
  add constraint sync_settings_sync_user_team check (
    sync_user_team_key is not null
    or (sync_user_team_name is null and sync_user_id is null and sync_user_name is null)
  );
