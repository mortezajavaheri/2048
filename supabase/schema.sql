-- ============================================================================
-- 2048 ARENA - schema (tables, constraints, indexes, triggers wiring)
-- Repeatable: safe to run multiple times.
-- Run order: schema.sql -> functions.sql -> policies.sql -> seed.sql
-- ============================================================================

-- ---------------------------------------------------------------- profiles --
create table if not exists public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  username        text not null,
  display_name    text not null,
  avatar          text not null default '🦊',
  bio             text not null default '',
  xp              integer not null default 0 check (xp >= 0),
  level           integer not null default 1 check (level >= 1),
  games_played    integer not null default 0 check (games_played >= 0),
  best_score      integer not null default 0 check (best_score >= 0),
  best_tile       integer not null default 0 check (best_tile >= 0),
  wins            integer not null default 0 check (wins >= 0),
  losses          integer not null default 0 check (losses >= 0),
  draws           integer not null default 0 check (draws >= 0),
  daily_completed integer not null default 0 check (daily_completed >= 0),
  daily_streak    integer not null default 0 check (daily_streak >= 0),
  last_daily_reward date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint profiles_username_format check (username ~ '^[A-Za-z0-9_]{3,20}$'),
  constraint profiles_display_name_len check (char_length(display_name) between 1 and 30),
  constraint profiles_bio_len check (char_length(bio) <= 160),
  constraint profiles_avatar_len check (char_length(avatar) between 1 and 16)
);
create unique index if not exists profiles_username_lower_uq on public.profiles (lower(username));
create index if not exists profiles_username_prefix_idx on public.profiles (lower(username) text_pattern_ops);

-- --------------------------------------------------------------- presence --
create table if not exists public.player_presence (
  user_id        uuid primary key references public.profiles (id) on delete cascade,
  online         boolean not null default false,
  last_active_at timestamptz not null default now(),
  activity       text check (activity in ('idle','classic','time_attack','big_board','daily','challenge','versus','match')),
  session_id     uuid,
  match_id       uuid
);

-- ---------------------------------------------------------------- friends --
create table if not exists public.friend_requests (
  id           uuid primary key default gen_random_uuid(),
  from_user    uuid not null references public.profiles (id) on delete cascade,
  to_user      uuid not null references public.profiles (id) on delete cascade,
  status       text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  constraint friend_requests_not_self check (from_user <> to_user)
);
create unique index if not exists friend_requests_pending_pair_uq
  on public.friend_requests (least(from_user, to_user), greatest(from_user, to_user)) where status = 'pending';
create index if not exists friend_requests_to_idx   on public.friend_requests (to_user, status);
create index if not exists friend_requests_from_idx on public.friend_requests (from_user, status);

create table if not exists public.friendships (
  user_a     uuid not null references public.profiles (id) on delete cascade,
  user_b     uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  constraint friendships_ordered check (user_a < user_b)
);
create index if not exists friendships_b_idx on public.friendships (user_b);

create table if not exists public.user_blocks (
  blocker    uuid not null references public.profiles (id) on delete cascade,
  blocked    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  constraint user_blocks_not_self check (blocker <> blocked)
);

create table if not exists public.user_reports (
  id         bigint generated always as identity primary key,
  reporter   uuid not null references public.profiles (id) on delete cascade,
  reported   uuid not null references public.profiles (id) on delete cascade,
  match_id   uuid,
  reason     text not null check (char_length(reason) between 1 and 300),
  created_at timestamptz not null default now()
);

-- -------------------------------------------------------- solo game data --
create table if not exists public.game_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  mode           text not null check (mode in ('classic','time60','time120','big5','big6','daily')),
  size           integer not null check (size between 4 and 6),
  seed           bigint not null check (seed between 1 and 2147483646),
  duration_limit integer check (duration_limit in (60, 120)),
  visibility     text not null default 'friends' check (visibility in ('private','friends','public')),
  status         text not null default 'active' check (status in ('active','finished','abandoned')),
  score          integer not null default 0 check (score >= 0),
  max_tile       integer not null default 0 check (max_tile >= 0),
  moves          integer not null default 0 check (moves >= 0),
  board          integer[],
  started_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  ended_at       timestamptz
);
create index if not exists game_sessions_user_idx on public.game_sessions (user_id, status);
create index if not exists game_sessions_active_idx on public.game_sessions (status, visibility) where status = 'active';

create table if not exists public.game_scores (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  session_id  uuid unique references public.game_sessions (id) on delete set null,
  match_id    uuid,
  mode        text not null check (mode in ('classic','time60','time120','big5','big6','daily','versus')),
  size        integer not null check (size between 4 and 6),
  score       integer not null check (score >= 0),
  max_tile    integer not null check (max_tile >= 0),
  moves       integer not null check (moves >= 0),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  verified    boolean not null default true,
  daily_day   date,
  created_at  timestamptz not null default now()
);
create index if not exists game_scores_mode_score_idx on public.game_scores (mode, score desc);
create index if not exists game_scores_created_idx    on public.game_scores (created_at desc);
create index if not exists game_scores_user_idx       on public.game_scores (user_id, created_at desc);
create unique index if not exists game_scores_daily_once_uq on public.game_scores (user_id, daily_day) where mode = 'daily';

create table if not exists public.daily_challenges (
  day        date primary key,
  seed       bigint not null check (seed between 1 and 2147483646),
  size       integer not null default 4 check (size between 4 and 6),
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------- multiplayer --
create table if not exists public.matches (
  id           uuid primary key default gen_random_uuid(),
  room_code    text not null,
  kind         text not null default 'room' check (kind in ('quick','invite','room','rematch')),
  status       text not null default 'waiting' check (status in ('waiting','lobby','countdown','playing','finished','cancelled')),
  is_private   boolean not null default true,
  size         integer not null default 4 check (size between 4 and 6),
  duration_sec integer not null default 120 check (duration_sec in (60, 120, 180)),
  seed         bigint not null check (seed between 1 and 2147483646),
  host_id      uuid not null references public.profiles (id) on delete cascade,
  invited_user uuid references public.profiles (id) on delete set null,
  allow_spectators boolean not null default true,
  winner_id    uuid references public.profiles (id) on delete set null,
  rematch_of   uuid references public.matches (id) on delete set null,
  end_reason   text check (end_reason in ('time','completed','forfeit','abandoned')),
  created_at   timestamptz not null default now(),
  starts_at    timestamptz,
  ends_at      timestamptz,
  finished_at  timestamptz
);
create unique index if not exists matches_room_code_active_uq on public.matches (room_code) where status in ('waiting','lobby','countdown','playing');
create unique index if not exists matches_rematch_open_uq on public.matches (rematch_of)
  where rematch_of is not null and status in ('waiting','lobby','countdown','playing');
create index if not exists matches_queue_idx on public.matches (kind, status, size, duration_sec, created_at) where status = 'waiting';
create index if not exists matches_host_idx on public.matches (host_id, created_at desc);

create table if not exists public.match_players (
  match_id  uuid not null references public.matches (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  ready     boolean not null default false,
  score     integer not null default 0 check (score >= 0),
  max_tile  integer not null default 0 check (max_tile >= 0),
  moves     integer not null default 0 check (moves >= 0),
  board     integer[],
  finished  boolean not null default false,
  verified  boolean not null default false,
  result    text check (result in ('win','loss','draw','forfeit')),
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (match_id, user_id)
);
create index if not exists match_players_user_idx on public.match_players (user_id, joined_at desc);

-- Move logs live in their own table: never readable by clients, never in realtime payloads.
create table if not exists public.match_logs (
  match_id uuid not null references public.matches (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  move_log text not null default '' check (char_length(move_log) <= 20000),
  primary key (match_id, user_id)
);

create table if not exists public.match_messages (
  id         bigint generated always as identity primary key,
  match_id   uuid not null references public.matches (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('text','emoji','quick')),
  body       text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists match_messages_match_idx on public.match_messages (match_id, id);
create index if not exists match_messages_rate_idx  on public.match_messages (user_id, created_at desc);

-- ------------------------------------------------- achievements / alerts --
create table if not exists public.achievements (
  code        text primary key,
  name        text not null,
  description text not null,
  icon        text not null,
  xp          integer not null default 0 check (xp >= 0),
  category    text not null default 'general',
  sort_order  integer not null default 0
);

create table if not exists public.user_achievements (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  code        text not null references public.achievements (code) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, code)
);

create table if not exists public.player_notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  type       text not null check (type in ('friend_request','friend_accepted','match_invite','invite_rejected','rematch','achievement','system')),
  title      text not null check (char_length(title) <= 100),
  body       text not null default '' check (char_length(body) <= 300),
  data       jsonb not null default '{}'::jsonb,
  read       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists player_notifications_user_idx on public.player_notifications (user_id, read, created_at desc);
