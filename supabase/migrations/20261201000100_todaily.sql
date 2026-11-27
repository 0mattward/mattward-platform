-- todaily: the final schema of DailyGameTracker's migrations (20261115031348 .. 20261127000000), moved into schema todaily.
-- Consolidated: columns added later by ALTER sit at the end of their table, so the physical layout matches the old chain.
-- The one-time data repairs of the old chain (the game-format data section of 20261126000000, the joined_on and
-- count_pre_join_results backfills of 20261127000000) are not repeated here: they already ran on the production data,
-- and a fresh database has no rows for them to touch. Bodies of security definer functions use fully qualified names
-- and search_path = '' (SPEC §5, D3).

-- Enum types ----------------------------------------------------------------------------------------------------------

create type todaily.metric_kind      as enum ('time', 'count', 'score', 'percent');
create type todaily.metric_direction as enum ('lower', 'higher');
create type todaily.game_status      as enum ('builtin', 'verified', 'community', 'hidden');
create type todaily.result_source    as enum ('paste', 'share_target', 'shortcut', 'api', 'manual');
create type todaily.group_role       as enum ('owner', 'member');
create type todaily.inbox_status     as enum ('pending', 'resolved', 'dismissed');

-- Tables --------------------------------------------------------------------------------------------------------------

create table todaily.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  username      text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name  text not null check (char_length(display_name) between 1 and 40),
  avatar_emoji  text not null default '🎲' check (char_length(avatar_emoji) between 1 and 16),
  timezone      text not null default 'UTC',
  is_admin      boolean not null default false,
  created_at    timestamptz not null default now()
);

create table todaily.games (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  name          text not null check (char_length(name) between 1 and 40),
  aliases       text[] not null default '{}',          -- other slugs that map to this game
  url           text,
  status        todaily.game_status not null default 'community',
  kind          todaily.metric_kind not null,
  direction     todaily.metric_direction not null,
  max_value     numeric,
  unit          text,                                    -- 'guesses', 'mistakes', … (count kind only)
  def           jsonb,                                   -- learned definition (04 §7); null for builtin
  epoch_date    date,                                    -- puzzle number → date anchor
  epoch_number  integer,
  created_by    uuid references todaily.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  check ((epoch_date is null) = (epoch_number is null))
);
create index games_aliases_idx on todaily.games using gin (aliases);

create table todaily.results (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references todaily.profiles (id) on delete cascade,
  game_id        uuid not null references todaily.games (id) on delete restrict,
  puzzle_key     text not null check (char_length(puzzle_key) between 1 and 20),
  puzzle_date    date not null,
  metric_value   numeric not null,                       -- seconds | count | points | percent
  failed         boolean not null default false,
  display_value  text not null check (char_length(display_value) <= 40),
  flags          jsonb not null default '{}',
  raw_text       text not null check (char_length(raw_text) <= 4000),
  source         todaily.result_source not null,
  created_at     timestamptz not null default now(),
  tiebreak       numeric not null default 0,            -- lower is better; equal values are split by it (absent = 0)
  unique (user_id, game_id, puzzle_key)
);
create index results_user_date_idx on todaily.results (user_id, puzzle_date desc);
create index results_game_date_idx on todaily.results (game_id, puzzle_date);
create index results_user_game_idx on todaily.results (user_id, game_id, puzzle_date desc);

create table todaily.inbox_items (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references todaily.profiles (id) on delete cascade,
  raw_text            text not null check (char_length(raw_text) <= 4000),
  source              todaily.result_source not null,
  status              todaily.inbox_status not null default 'pending',
  resolved_result_id  uuid references todaily.results (id) on delete set null,
  created_at          timestamptz not null default now(),
  -- The IANA time zone a submission was dated with. Null for items created before that column existed.
  timezone            text check (timezone is null or char_length(timezone) between 1 and 64)
);
create index inbox_user_status_idx on todaily.inbox_items (user_id, status, created_at desc);

create table todaily.groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 1 and 40),
  invite_code  text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 12),
  created_by   uuid references todaily.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  count_pre_join_results boolean not null default false  -- docs/01 R18: owner's choice; new groups start off
);

create table todaily.group_members (
  group_id   uuid not null references todaily.groups (id) on delete cascade,
  user_id    uuid not null references todaily.profiles (id) on delete cascade,
  role       todaily.group_role not null default 'member',
  joined_at  timestamptz not null default now(),
  -- The member's join date in the member's time zone. The default is a placeholder; the trigger sets the real value.
  joined_on  date not null default current_date,
  primary key (group_id, user_id)
);
create index group_members_user_idx on todaily.group_members (user_id);

create table todaily.group_game_settings (
  group_id  uuid not null references todaily.groups (id) on delete cascade,
  game_id   uuid not null references todaily.games (id) on delete cascade,
  excluded  boolean not null default false,
  primary key (group_id, game_id)
);

create table todaily.ingest_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references todaily.profiles (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 40),
  token_hash    text not null unique,                    -- sha256 hex of the full token
  token_prefix  text not null,                           -- first 8 chars, for display
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
create index ingest_tokens_user_idx on todaily.ingest_tokens (user_id);

-- Audit of admin edits to the game registry (docs/03-data-model.md §3d). No foreign key on game_id: a merged game is deleted.
create table todaily.admin_audit (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid references todaily.profiles (id) on delete set null,
  action      text not null check (action in ('game_update', 'game_merge')),
  game_id     uuid not null,
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index admin_audit_game_idx on todaily.admin_audit (game_id, created_at desc);
create index admin_audit_admin_idx on todaily.admin_audit (admin_id);

-- Row level security --------------------------------------------------------------------------------------------------

alter table todaily.profiles            enable row level security;
alter table todaily.games               enable row level security;
alter table todaily.results             enable row level security;
alter table todaily.inbox_items         enable row level security;
alter table todaily.groups              enable row level security;
alter table todaily.group_members       enable row level security;
alter table todaily.group_game_settings enable row level security;
alter table todaily.ingest_tokens       enable row level security;
alter table todaily.admin_audit         enable row level security;

-- Helper functions. SECURITY DEFINER so policies can consult group_members without recursion.
create or replace function todaily.is_group_member(gid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from todaily.group_members
    where group_id = gid and user_id = (select auth.uid())
  );
$$;

create or replace function todaily.shares_group_with(other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from todaily.group_members a
    join todaily.group_members b on a.group_id = b.group_id
    where a.user_id = (select auth.uid()) and b.user_id = other
  );
$$;

create or replace function todaily.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select is_admin from todaily.profiles where id = (select auth.uid())), false);
$$;

-- Invite preview for the /join page. The invite code is the capability, so anon may call it.
create or replace function todaily.get_invite_preview(code text)
returns table (group_id uuid, name text, member_count bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, (select count(*) from todaily.group_members m where m.group_id = g.id)
  from todaily.groups g
  where g.invite_code = code;
$$;

-- Recomputes puzzle dates after an epoch change (admin_games). A derived date outside the sanity window of
-- docs/03 §4 is left alone. Returns the rows changed.
create or replace function todaily.recompute_puzzle_dates(gid uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_date date;
  v_number integer;
  n integer;
begin
  select g.epoch_date, g.epoch_number into v_date, v_number from todaily.games g where g.id = gid;
  if v_date is null or v_number is null then
    return 0;
  end if;
  with numbered as materialized (  -- one step per filter, so a key is only cast once it is known to be a number
    select r.id, r.puzzle_date, r.created_at, r.puzzle_key::bigint - v_number as day_offset
      from todaily.results r
     where r.game_id = gid and case when r.puzzle_key ~ '^[0-9]{1,9}$' then true else false end
  ), derived as materialized (
    select d.id, d.puzzle_date, d.created_at, v_date + d.day_offset::integer as new_date
      from numbered d
     where abs(d.day_offset) <= 36500
  )
  update todaily.results r
     set puzzle_date = d.new_date
    from derived d
   where r.id = d.id
     and d.new_date <> d.puzzle_date
     and d.new_date between (d.created_at at time zone 'UTC')::date - 3651 and (d.created_at at time zone 'UTC')::date + 2;
  get diagnostics n = row_count;
  return n;
end $$;

-- Policies ------------------------------------------------------------------------------------------------------------

create policy profiles_select on todaily.profiles for select to authenticated
  using (id = (select auth.uid()) or todaily.shares_group_with(id));

create policy games_select on todaily.games for select to authenticated
  using (status <> 'hidden' or (select todaily.is_admin()));

create policy results_select on todaily.results for select to authenticated
  using (user_id = (select auth.uid()) or todaily.shares_group_with(user_id));

create policy inbox_select on todaily.inbox_items for select to authenticated
  using (user_id = (select auth.uid()));

create policy groups_select on todaily.groups for select to authenticated
  using (todaily.is_group_member(id));

create policy group_members_select on todaily.group_members for select to authenticated
  using (todaily.is_group_member(group_id));

create policy group_game_settings_select on todaily.group_game_settings for select to authenticated
  using (todaily.is_group_member(group_id));

-- Privileges ----------------------------------------------------------------------------------------------------------
-- Read-only for signed-in users on the tables the browser reads; nothing for anon. Server-only tables get nothing.

revoke all on all tables in schema todaily from anon, authenticated;
grant select on todaily.profiles, todaily.games, todaily.results, todaily.inbox_items,
                todaily.groups, todaily.group_members, todaily.group_game_settings
  to authenticated;
-- ingest_tokens and admin_audit: no grants at all. Server-only.

revoke execute on function todaily.is_group_member(uuid), todaily.shares_group_with(uuid), todaily.is_admin() from public, anon;
grant  execute on function todaily.is_group_member(uuid), todaily.shares_group_with(uuid), todaily.is_admin() to authenticated;
revoke execute on function todaily.get_invite_preview(text) from public;
grant  execute on function todaily.get_invite_preview(text) to anon, authenticated;
revoke execute on function todaily.recompute_puzzle_dates(uuid) from public, anon, authenticated;

-- Group functions: membership changes that must be atomic (docs/03-data-model.md §3a).
-- Called only by server code with the secret key (service_role). Limits: docs/01 R13.

create or replace function todaily.create_group(p_user uuid, p_name text)
returns table (outcome text, group_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_group uuid;
begin
  -- Lock the creator's profile: one user's creates and joins run one at a time, so the limit holds.
  perform 1 from todaily.profiles p where p.id = p_user for no key update;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if (select count(*) from todaily.group_members m where m.user_id = p_user) >= 20 then
    return query select 'limit_reached'::text, null::uuid;
    return;
  end if;
  insert into todaily.groups (name, created_by) values (p_name, p_user) returning id into v_group;
  insert into todaily.group_members (group_id, user_id, role) values (v_group, p_user, 'owner');
  return query select 'created'::text, v_group;
end $$;

create or replace function todaily.join_group(p_user uuid, p_code text)
returns table (outcome text, group_id uuid)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_group uuid;
begin
  -- Lock order everywhere: the user's profile first, then the group.
  perform 1 from todaily.profiles p where p.id = p_user for no key update;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select g.id into v_group from todaily.groups g where g.invite_code = p_code for no key update;
  if v_group is null then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if exists (select 1 from todaily.group_members m where m.group_id = v_group and m.user_id = p_user) then
    return query select 'already_member'::text, v_group;
    return;
  end if;
  if (select count(*) from todaily.group_members m where m.group_id = v_group) >= 50 then
    return query select 'group_full'::text, null::uuid;
    return;
  end if;
  if (select count(*) from todaily.group_members m where m.user_id = p_user) >= 20 then
    return query select 'limit_reached'::text, null::uuid;
    return;
  end if;
  insert into todaily.group_members (group_id, user_id, role) values (v_group, p_user, 'member');
  return query select 'joined'::text, v_group;
end $$;

create or replace function todaily.leave_group(p_user uuid, p_group uuid)
returns text
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_role todaily.group_role;
  v_next uuid;
begin
  perform 1 from todaily.groups g where g.id = p_group for no key update;
  if not found then
    return 'not_found';
  end if;
  delete from todaily.group_members m
   where m.group_id = p_group and m.user_id = p_user
  returning m.role into v_role;
  if v_role is null then
    return 'not_found';
  end if;
  -- docs/01 R15: the longest-standing remaining member (earliest joined_at, then lowest user id).
  select m.user_id into v_next
    from todaily.group_members m
   where m.group_id = p_group
   order by m.joined_at, m.user_id
   limit 1;
  if v_next is null then
    delete from todaily.groups g where g.id = p_group;
    return 'deleted';
  end if;
  if v_role = 'owner' then
    update todaily.group_members m set role = 'owner' where m.group_id = p_group and m.user_id = v_next;
    return 'transferred';
  end if;
  return 'left';
end $$;

revoke execute on function todaily.create_group(uuid, text), todaily.join_group(uuid, text), todaily.leave_group(uuid, uuid)
  from public, anon, authenticated;
grant execute on function todaily.create_group(uuid, text), todaily.join_group(uuid, text), todaily.leave_group(uuid, uuid)
  to service_role;

-- Group owner guard (docs/01 R15): a group always has an owner while it has members, and no group outlives its last
-- member, however the membership row goes away: leave, removal, account deletion (cascade), or a delete in the dashboard.
create or replace function todaily.keep_group_owned()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Serialises with leave_group and join_group, which lock the same row. Not found: the group itself is being deleted.
  perform 1 from todaily.groups g where g.id = old.group_id for no key update;
  if not found then
    return null;
  end if;
  if not exists (select 1 from todaily.group_members m where m.group_id = old.group_id) then
    delete from todaily.groups g where g.id = old.group_id;
    return null;
  end if;
  if not exists (select 1 from todaily.group_members m where m.group_id = old.group_id and m.role = 'owner') then
    update todaily.group_members m set role = 'owner'
     where m.group_id = old.group_id
       and m.user_id = (select n.user_id from todaily.group_members n
                         where n.group_id = old.group_id order by n.joined_at, n.user_id limit 1);
  end if;
  return null;
end $$;

revoke execute on function todaily.keep_group_owned() from public, anon, authenticated;

create trigger group_members_keep_owned
  after delete on todaily.group_members
  for each row execute function todaily.keep_group_owned();

-- Admin game registry, each change in one transaction (docs/03-data-model.md §3d).
-- Called only by server code with the secret key (service_role), after requireAdmin().

-- p_patch holds only the changed columns, already validated by the server.
-- outcome: 'updated' | 'not_found' | 'forbidden' | 'alias_taken'
create or replace function todaily.admin_update_game(p_admin uuid, p_game uuid, p_patch jsonb)
returns table (outcome text, recomputed integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_old todaily.games%rowtype;
  v_aliases text[];
  v_epoch_changed boolean;
  v_recomputed integer := 0;
begin
  if not exists (select 1 from todaily.profiles p where p.id = p_admin and p.is_admin) then
    return query select 'forbidden'::text, 0;
    return;
  end if;
  select * into v_old from todaily.games g where g.id = p_game for update;
  if not found then
    return query select 'not_found'::text, 0;
    return;
  end if;
  v_aliases := v_old.aliases;
  if p_patch ? 'aliases' then
    v_aliases := array(select jsonb_array_elements_text(p_patch -> 'aliases'));
    if v_old.slug = any (v_aliases) or exists (
      select 1 from todaily.games g
       where g.id <> p_game and (g.slug = any (v_aliases) or g.aliases && v_aliases)
    ) then
      return query select 'alias_taken'::text, 0;
      return;
    end if;
  end if;
  update todaily.games g set
    name         = case when p_patch ? 'name'         then p_patch ->> 'name' else g.name end,
    url          = case when p_patch ? 'url'          then p_patch ->> 'url' else g.url end,
    status       = case when p_patch ? 'status'       then (p_patch ->> 'status')::todaily.game_status else g.status end,
    kind         = case when p_patch ? 'kind'         then (p_patch ->> 'kind')::todaily.metric_kind else g.kind end,
    direction    = case when p_patch ? 'direction'    then (p_patch ->> 'direction')::todaily.metric_direction else g.direction end,
    max_value    = case when p_patch ? 'max_value'    then (p_patch ->> 'max_value')::numeric else g.max_value end,
    unit         = case when p_patch ? 'unit'         then p_patch ->> 'unit' else g.unit end,
    aliases      = v_aliases,
    def          = case when p_patch ? 'def'          then p_patch -> 'def' else g.def end,
    epoch_date   = case when p_patch ? 'epoch_date'   then (p_patch ->> 'epoch_date')::date else g.epoch_date end,
    epoch_number = case when p_patch ? 'epoch_number' then (p_patch ->> 'epoch_number')::integer else g.epoch_number end
  where g.id = p_game
  returning (g.epoch_date is distinct from v_old.epoch_date or g.epoch_number is distinct from v_old.epoch_number)
  into v_epoch_changed;
  if v_epoch_changed then
    v_recomputed := todaily.recompute_puzzle_dates(p_game);
  end if;
  insert into todaily.admin_audit (admin_id, action, game_id, detail)
  values (p_admin, 'game_update', p_game, jsonb_build_object(
    'before', (select coalesce(jsonb_object_agg(k.key, to_jsonb(v_old) -> k.key), '{}'::jsonb)
                 from jsonb_object_keys(p_patch) as k(key)),
    'patch', p_patch,
    'recomputed', v_recomputed));
  return query select 'updated'::text, v_recomputed;
end $$;

-- Moves every result of the source game to the target, then deletes the source.
-- outcome: 'merged' | 'not_found' | 'forbidden' | 'same_game' | 'builtin_source' | 'target_hidden' | 'kind_mismatch'
create or replace function todaily.admin_merge_games(p_admin uuid, p_source uuid, p_target uuid)
returns table (outcome text, moved integer, dropped integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_source todaily.games%rowtype;
  v_target todaily.games%rowtype;
  v_moved integer;
  v_dropped integer;
begin
  if not exists (select 1 from todaily.profiles p where p.id = p_admin and p.is_admin) then
    return query select 'forbidden'::text, 0, 0;
    return;
  end if;
  if p_source = p_target then
    return query select 'same_game'::text, 0, 0;
    return;
  end if;
  -- Inserting a result takes a key-share lock on its game, so it waits for this and then fails: the source is gone.
  perform 1 from todaily.games g where g.id in (p_source, p_target) order by g.id for update;
  select * into v_source from todaily.games g where g.id = p_source;
  if not found then
    return query select 'not_found'::text, 0, 0;
    return;
  end if;
  select * into v_target from todaily.games g where g.id = p_target;
  if not found then
    return query select 'not_found'::text, 0, 0;
    return;
  end if;
  if v_source.status = 'builtin' then
    return query select 'builtin_source'::text, 0, 0;
    return;
  end if;
  if v_target.status = 'hidden' then
    return query select 'target_hidden'::text, 0, 0;
    return;
  end if;
  if v_source.kind <> v_target.kind then
    return query select 'kind_mismatch'::text, 0, 0;
    return;
  end if;
  -- docs/01 R5: one result per user and puzzle. The target's result wins.
  delete from todaily.results s
   where s.game_id = p_source
     and exists (select 1 from todaily.results t
                  where t.game_id = p_target and t.user_id = s.user_id and t.puzzle_key = s.puzzle_key);
  get diagnostics v_dropped = row_count;
  update todaily.results s set game_id = p_target where s.game_id = p_source;
  get diagnostics v_moved = row_count;
  -- A group that excluded the source keeps excluding it, unless it already has a setting for the target.
  insert into todaily.group_game_settings (group_id, game_id, excluded)
  select s.group_id, p_target, true from todaily.group_game_settings s
   where s.game_id = p_source and s.excluded
  on conflict (group_id, game_id) do nothing;
  delete from todaily.games g where g.id = p_source;
  update todaily.games g set aliases = array(
    select distinct a from unnest(v_target.aliases || v_source.slug || v_source.aliases) as a
     where a <> v_target.slug order by a)
   where g.id = p_target;
  perform todaily.recompute_puzzle_dates(p_target);
  insert into todaily.admin_audit (admin_id, action, game_id, detail)
  values (p_admin, 'game_merge', p_source, jsonb_build_object(
    'source', to_jsonb(v_source) - 'created_by', 'target_id', p_target, 'moved', v_moved, 'dropped', v_dropped));
  return query select 'merged'::text, v_moved, v_dropped;
end $$;

revoke execute on function todaily.admin_update_game(uuid, uuid, jsonb), todaily.admin_merge_games(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function todaily.admin_update_game(uuid, uuid, jsonb), todaily.admin_merge_games(uuid, uuid, uuid)
  to service_role;

-- Member join dates in the member's time zone ------------------------------------------------------------------------

create or replace function todaily.local_date_at(p_at timestamptz, p_tz text)
returns date
language plpgsql stable set search_path = '' as $$
begin
  return (p_at at time zone p_tz)::date;
exception when others then
  -- A zone Postgres does not know: fall back to UTC rather than fail the insert.
  return (p_at at time zone 'UTC')::date;
end $$;

revoke execute on function todaily.local_date_at(timestamptz, text) from public, anon, authenticated;

create or replace function todaily.set_member_joined_on()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.joined_on := todaily.local_date_at(
    new.joined_at,
    coalesce((select p.timezone from todaily.profiles p where p.id = new.user_id), 'UTC'));
  return new;
end $$;

revoke execute on function todaily.set_member_joined_on() from public, anon, authenticated;

create trigger group_members_joined_on
  before insert or update of joined_at, joined_on on todaily.group_members
  for each row execute function todaily.set_member_joined_on();
