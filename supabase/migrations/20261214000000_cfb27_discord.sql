-- cfb27: the Discord bot and the read-only API (CFB27 repo docs/discord-bot.md, ADR 0015, ADR 0016).
--   * discord_settings: one row. The feed switch, the channel of each feed type, and the feed start time.
--   * discord_links: which Discord user coaches which member (an admin sets it by hand).
--   * discord_posts: one row for each feed post or webhook delivery, so a retried tick does not post twice.
--   * pickem_picks: one pick for each Discord user and game.
--   * api_keys: read-only API keys. Only the sha256 hash of a key is stored.

-- Discord ids are snowflakes: decimal strings of up to 20 digits.
create table cfb27.discord_settings (
  id                 int primary key default 1 check (id = 1),
  feed_enabled       boolean not null default false,
  recap_channel_id   text check (recap_channel_id ~ '^[0-9]{5,25}$'),
  game_channel_id    text check (game_channel_id ~ '^[0-9]{5,25}$'),
  pickem_channel_id  text check (pickem_channel_id ~ '^[0-9]{5,25}$'),
  -- Box scores and periods older than this time are never posted. Set when an admin turns the feed on.
  feed_started_at    timestamptz,
  updated_by         text,
  updated_at         timestamptz not null default now()
);

insert into cfb27.discord_settings (id) values (1);

create table cfb27.discord_links (
  discord_user_id text primary key check (discord_user_id ~ '^[0-9]{5,25}$'),
  -- The member's user_name in the Dynasty API. It stays the same across game editions.
  member_name     text not null check (length(member_name) between 1 and 80),
  added_by        text,
  added_at        timestamptz not null default now()
);

-- One Discord user for each member.
create unique index discord_links_member on cfb27.discord_links (lower(member_name));

create table cfb27.discord_posts (
  kind        text not null check (kind in ('game_final','recap','pickem','webhook')),
  -- What the post is about, for example game:2026:123, recap:2026:45, pickem:2026:6:1, or webhook:<key id>:game:2026:123.
  ref         text not null check (length(ref) between 1 and 200),
  status      text not null check (status in ('pending','posted','error','skipped')),
  attempts    int not null default 0,
  channel_id  text,
  message_id  text,
  error       text check (length(error) <= 500),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (kind, ref)
);

create index discord_posts_open on cfb27.discord_posts (status, updated_at) where status in ('pending','error');

create table cfb27.pickem_picks (
  season          int not null,
  game_key        bigint not null,
  discord_user_id text not null check (discord_user_id ~ '^[0-9]{5,25}$'),
  -- The Discord display name when the pick was made, for the leaderboard.
  discord_name    text not null default '' check (length(discord_name) <= 100),
  team_key        bigint not null,
  picked_at       timestamptz not null default now(),
  primary key (season, game_key, discord_user_id)
);

create index pickem_picks_user on cfb27.pickem_picks (season, discord_user_id);

create table cfb27.api_keys (
  id             bigint generated always as identity primary key,
  name           text not null check (length(name) between 1 and 80),
  -- The first characters of the key, so an admin can tell the keys apart. Not enough to use the key.
  key_prefix     text not null check (length(key_prefix) between 4 and 16),
  -- sha256 of the full key, lower-case hex.
  key_hash       text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_by     text,
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz,
  revoked_at     timestamptz,
  -- Optional game-final webhook. The secret signs each delivery (HMAC-SHA256).
  webhook_url    text check (webhook_url ~ '^https://'),
  webhook_secret text,
  check ((webhook_url is null) = (webhook_secret is null))
);

alter table cfb27.discord_settings enable row level security;
alter table cfb27.discord_links    enable row level security;
alter table cfb27.discord_posts    enable row level security;
alter table cfb27.pickem_picks     enable row level security;
alter table cfb27.api_keys         enable row level security;

-- Default privileges (20261203000100) grant the tables and the sequence to cfb27_app. Each new table needs its policy.
create policy cfb27_app_all on cfb27.discord_settings for all to cfb27_app using (true) with check (true);
create policy cfb27_app_all on cfb27.discord_links    for all to cfb27_app using (true) with check (true);
create policy cfb27_app_all on cfb27.discord_posts    for all to cfb27_app using (true) with check (true);
create policy cfb27_app_all on cfb27.pickem_picks     for all to cfb27_app using (true) with check (true);
create policy cfb27_app_all on cfb27.api_keys         for all to cfb27_app using (true) with check (true);
