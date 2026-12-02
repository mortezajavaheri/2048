-- ============================================================================
-- 2048 ARENA - Row Level Security, table privileges, Realtime publication
-- Repeatable. Run after functions.sql.
--
-- Model: clients may only READ (through RLS) plus a few cosmetic profile edits.
-- Every other write goes through SECURITY DEFINER functions in functions.sql.
-- ============================================================================

-- Supabase grants broad default privileges to anon/authenticated. Remove them first.
revoke all on table
  public.profiles, public.player_presence, public.friend_requests, public.friendships, public.user_blocks,
  public.user_reports, public.game_sessions, public.game_scores, public.daily_challenges, public.matches,
  public.match_players, public.match_logs, public.match_messages, public.achievements, public.user_achievements,
  public.player_notifications
from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

alter table public.profiles             enable row level security;
alter table public.player_presence      enable row level security;
alter table public.friend_requests      enable row level security;
alter table public.friendships          enable row level security;
alter table public.user_blocks          enable row level security;
alter table public.user_reports         enable row level security;
alter table public.game_sessions        enable row level security;
alter table public.game_scores          enable row level security;
alter table public.daily_challenges     enable row level security;
alter table public.matches              enable row level security;
alter table public.match_players        enable row level security;
alter table public.match_logs           enable row level security;
alter table public.match_messages       enable row level security;
alter table public.achievements         enable row level security;
alter table public.user_achievements    enable row level security;
alter table public.player_notifications enable row level security;

-- ---- profiles: public cosmetic data; owner edits ONLY cosmetic columns ----
grant select on public.profiles to authenticated;
grant update (username, display_name, avatar, bio) on public.profiles to authenticated;
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- ---- presence: only yourself and your friends -------------------------------
grant select on public.player_presence to authenticated;
drop policy if exists presence_select on public.player_presence;
create policy presence_select on public.player_presence for select to authenticated
  using (user_id = auth.uid() or public.are_friends(user_id, auth.uid()));

-- ---- friend requests / friendships: parties only (writes via RPC) -----------
grant select on public.friend_requests to authenticated;
drop policy if exists friend_requests_select on public.friend_requests;
create policy friend_requests_select on public.friend_requests for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid());

grant select on public.friendships to authenticated;
drop policy if exists friendships_select on public.friendships;
create policy friendships_select on public.friendships for select to authenticated
  using (user_a = auth.uid() or user_b = auth.uid());

grant select on public.user_blocks to authenticated;
drop policy if exists user_blocks_select on public.user_blocks;
create policy user_blocks_select on public.user_blocks for select to authenticated using (blocker = auth.uid());

-- user_reports: no client access at all (RLS on, no policy, no grant)

-- ---- solo sessions: owner, or friends/public viewers while active -----------
grant select on public.game_sessions to authenticated;
drop policy if exists game_sessions_select on public.game_sessions;
create policy game_sessions_select on public.game_sessions for select to authenticated
  using (public.can_view_session(id));

-- ---- scores & daily: world-readable among signed-in users; no client writes ---
grant select on public.game_scores to authenticated;
drop policy if exists game_scores_select on public.game_scores;
create policy game_scores_select on public.game_scores for select to authenticated using (true);

grant select on public.daily_challenges to anon, authenticated;
drop policy if exists daily_select on public.daily_challenges;
create policy daily_select on public.daily_challenges for select to anon, authenticated using (true);

-- ---- matches: participants, invited user, authorised friend-spectators ------
grant select on public.matches to authenticated;
drop policy if exists matches_select on public.matches;
create policy matches_select on public.matches for select to authenticated using (public.can_view_match(id));

grant select on public.match_players to authenticated;
drop policy if exists match_players_select on public.match_players;
create policy match_players_select on public.match_players for select to authenticated using (public.can_view_match(match_id));

-- match_logs: no client access (RLS on, no policy, no grant)

-- ---- chat: same audience as the match, minus people I blocked ---------------
grant select on public.match_messages to authenticated;
drop policy if exists match_messages_select on public.match_messages;
create policy match_messages_select on public.match_messages for select to authenticated
  using (public.can_view_match(match_id)
         and not exists (select 1 from public.user_blocks b where b.blocker = auth.uid() and b.blocked = match_messages.user_id));

-- ---- achievements -----------------------------------------------------------
grant select on public.achievements to anon, authenticated;
drop policy if exists achievements_select on public.achievements;
create policy achievements_select on public.achievements for select to anon, authenticated using (true);

grant select on public.user_achievements to authenticated;
drop policy if exists user_achievements_select on public.user_achievements;
create policy user_achievements_select on public.user_achievements for select to authenticated using (true);

-- ---- notifications: own only; may only flip the read flag -------------------
grant select on public.player_notifications to authenticated;
grant update (read) on public.player_notifications to authenticated;
grant delete on public.player_notifications to authenticated;
drop policy if exists notifications_select on public.player_notifications;
create policy notifications_select on public.player_notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists notifications_update on public.player_notifications;
create policy notifications_update on public.player_notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notifications_delete on public.player_notifications;
create policy notifications_delete on public.player_notifications for delete to authenticated using (user_id = auth.uid());

-- ---- Realtime ---------------------------------------------------------------
-- postgres_changes events are filtered by the RLS policies above.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['player_presence','friend_requests','friendships','game_sessions','game_scores',
                             'matches','match_players','match_messages','player_notifications'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
