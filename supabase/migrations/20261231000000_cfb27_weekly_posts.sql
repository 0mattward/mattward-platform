-- cfb27: the posts of the Discord command /weekly-schedule (CFB27 repo docs/discord-bot.md, "/weekly-schedule").
-- One row for each post. The site edits the message when a game of the week is played, until every game is played.

create table cfb27.discord_weekly_posts (
  message_id   text primary key check (message_id ~ '^[0-9]{5,25}$'),
  channel_id   text not null check (channel_id ~ '^[0-9]{5,25}$'),
  season       int not null,
  -- The week number that the caller typed. A number above the last numbered week is a bowl week.
  week         int not null check (week >= 0),
  user_date    text not null check (length(user_date) <= 100),
  cpu_date     text not null check (length(cpu_date) <= 100),
  -- The text of the message now, so an edit that changes nothing is not sent.
  content      text not null check (length(content) <= 2000),
  -- 'open': edits can still come. 'closed': the week is over, or the message cannot be edited.
  status       text not null default 'open' check (status in ('open','closed')),
  -- The fetched_at of the schedule snapshot that the message shows. Null: not checked yet.
  schedule_at  timestamptz,
  -- Failed edits in a row for the newest schedule.
  attempts     int not null default 0,
  error        text check (length(error) <= 500),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index discord_weekly_posts_open on cfb27.discord_weekly_posts (created_at) where status = 'open';

alter table cfb27.discord_weekly_posts enable row level security;

-- Default privileges (20261203000100) grant the table to cfb27_app. Each new table needs its policy.
create policy cfb27_app_all on cfb27.discord_weekly_posts for all to cfb27_app using (true) with check (true);
