-- ============================================================================
-- 2048 ARENA - database functions (all validation lives here)
-- Clients never write game tables directly; they call these SECURITY DEFINER
-- functions, which derive the acting user from auth.uid() only.
-- Repeatable. Run after schema.sql.
-- ============================================================================

-- ------------------------------------------------------------- utilities --
create or replace function public._level_for_xp(p_xp integer)
returns integer language sql immutable as
$$ select floor(sqrt(greatest(p_xp, 0) / 100.0))::integer + 1 $$;

create or replace function public.daily_seed(p_day date)
returns bigint language sql immutable as
$$ select (((p_day - date '1970-01-01')::bigint * 2654435761) % 2147483646) + 1 $$;

create or replace function public._rand_seed()
returns bigint language sql volatile as
$$ select 1 + floor(random() * 2147483000)::bigint $$;

create or replace function public._touch_updated_at()
returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public._touch_updated_at();

-- Profiles can't have counters/level tampered with, even by the owner, because
-- column-level UPDATE grants only allow cosmetic columns (see policies.sql).

-- -------------------------------------------------- new user -> profile --
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_name text;
  v_disp text;
  v_try  text;
  v_i    integer := 0;
begin
  v_name := regexp_replace(coalesce(new.raw_user_meta_data ->> 'username', ''), '[^A-Za-z0-9_]', '', 'g');
  if char_length(v_name) < 3 then
    v_name := 'player' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  v_name := left(v_name, 20);
  v_try := v_name;
  while exists (select 1 from public.profiles where lower(username) = lower(v_try)) loop
    v_i := v_i + 1;
    v_try := left(v_name, 20 - char_length(v_i::text)) || v_i::text;
  end loop;
  v_disp := left(nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''), 30);
  insert into public.profiles (id, username, display_name)
  values (new.id, v_try, coalesce(v_disp, v_try));
  insert into public.player_presence (user_id) values (new.id);
  return new;
end
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- --------------------------------------------------------- relationships --
create or replace function public.are_friends(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select a is not null and b is not null and exists (
     select 1 from public.friendships f where f.user_a = least(a, b) and f.user_b = greatest(a, b)) $$;

create or replace function public._is_blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select exists (select 1 from public.user_blocks
                   where (blocker = a and blocked = b) or (blocker = b and blocked = a)) $$;

create or replace function public.can_view_session(p_session uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as
$$
  select exists (
    select 1 from public.game_sessions s
    where s.id = p_session and auth.uid() is not null and (
      s.user_id = auth.uid()
      or (s.status = 'active' and not public._is_blocked(s.user_id, auth.uid())
          and (s.visibility = 'public' or (s.visibility = 'friends' and public.are_friends(s.user_id, auth.uid()))))
    ))
$$;

create or replace function public.can_view_match(p_match uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as
$$
  select auth.uid() is not null and exists (
    select 1 from public.matches m
    where m.id = p_match and (
      exists (select 1 from public.match_players mp where mp.match_id = m.id and mp.user_id = auth.uid())
      or m.invited_user = auth.uid()
      or (m.allow_spectators and m.status in ('lobby','countdown','playing','finished')
          and exists (select 1 from public.match_players mp
                      where mp.match_id = m.id
                        and public.are_friends(mp.user_id, auth.uid())
                        and not public._is_blocked(mp.user_id, auth.uid())))
    ))
$$;

create or replace function public._require_user()
returns uuid language plpgsql stable as
$$
declare v uuid := auth.uid();
begin
  if v is null then raise exception 'not_authenticated'; end if;
  return v;
end
$$;

-- ------------------------------------------------------- notifications --
create or replace function public._notify(p_user uuid, p_type text, p_title text, p_body text, p_data jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public, pg_temp as
$$ insert into public.player_notifications (user_id, type, title, body, data)
   values (p_user, p_type, left(p_title, 100), left(coalesce(p_body, ''), 300), coalesce(p_data, '{}'::jsonb)) $$;

-- -------------------------------------------------------------- presence --
create or replace function public._set_presence(p_user uuid, p_online boolean, p_activity text, p_session uuid, p_match uuid)
returns void language sql security definer set search_path = public, pg_temp as
$$
  insert into public.player_presence (user_id, online, last_active_at, activity, session_id, match_id)
  values (p_user, p_online, now(), case when p_online then p_activity end, p_session, p_match)
  on conflict (user_id) do update set online = excluded.online, last_active_at = now(),
    activity = excluded.activity, session_id = excluded.session_id, match_id = excluded.match_id
$$;

create or replace function public.heartbeat(p_activity text default 'idle', p_session uuid default null, p_match uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user();
  v_act text := p_activity;
  v_sess uuid := null;
  v_match uuid := null;
begin
  if v_act is null or v_act not in ('idle','classic','time_attack','big_board','daily','challenge','versus','match') then
    v_act := 'idle';
  end if;
  -- Only attach ids that really belong to the caller (prevents spoofing "watchable" sessions).
  if p_session is not null and exists (select 1 from public.game_sessions s where s.id = p_session and s.user_id = v_uid and s.status = 'active') then
    v_sess := p_session;
  end if;
  if p_match is not null and exists (select 1 from public.match_players mp where mp.match_id = p_match and mp.user_id = v_uid) then
    v_match := p_match;
  end if;
  perform public._set_presence(v_uid, true, v_act, v_sess, v_match);
end
$$;

create or replace function public.go_offline()
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  perform public._set_presence(v_uid, false, null, null, null);
end
$$;

-- --------------------------------------------------------------- friends --
create or replace function public._accept_request(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare r public.friend_requests%rowtype; v_name text;
begin
  select * into r from public.friend_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'request_not_found'; end if;
  update public.friend_requests set status = 'accepted', responded_at = now() where id = p_id;
  insert into public.friendships (user_a, user_b) values (least(r.from_user, r.to_user), greatest(r.from_user, r.to_user))
  on conflict do nothing;
  select display_name into v_name from public.profiles where id = r.to_user;
  perform public._notify(r.from_user, 'friend_accepted', 'Friend request accepted', v_name || ' is now your friend.',
                         jsonb_build_object('user_id', r.to_user));
end
$$;

create or replace function public.send_friend_request(p_to uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user();
  v_rev uuid;
  v_id  uuid;
  v_name text;
begin
  if p_to is null or p_to = v_uid then raise exception 'invalid_target'; end if;
  if not exists (select 1 from public.profiles where id = p_to) then raise exception 'user_not_found'; end if;
  if public._is_blocked(v_uid, p_to) then raise exception 'blocked'; end if;
  if public.are_friends(v_uid, p_to) then raise exception 'already_friends'; end if;
  select id into v_rev from public.friend_requests where from_user = p_to and to_user = v_uid and status = 'pending';
  if found then
    perform public._accept_request(v_rev);
    return v_rev;
  end if;
  if exists (select 1 from public.friend_requests where from_user = v_uid and to_user = p_to and status = 'pending') then
    raise exception 'already_requested';
  end if;
  if (select count(*) from public.friend_requests where from_user = v_uid and status = 'pending') >= 50 then
    raise exception 'too_many_requests';
  end if;
  insert into public.friend_requests (from_user, to_user) values (v_uid, p_to) returning id into v_id;
  select display_name into v_name from public.profiles where id = v_uid;
  perform public._notify(p_to, 'friend_request', 'New friend request', v_name || ' wants to be your friend.',
                         jsonb_build_object('request_id', v_id, 'user_id', v_uid));
  return v_id;
end
$$;

create or replace function public.respond_friend_request(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); r public.friend_requests%rowtype;
begin
  select * into r from public.friend_requests where id = p_id and to_user = v_uid and status = 'pending' for update;
  if not found then raise exception 'request_not_found'; end if;
  if p_accept then
    perform public._accept_request(p_id);
  else
    update public.friend_requests set status = 'rejected', responded_at = now() where id = p_id;
  end if;
end
$$;

create or replace function public.cancel_friend_request(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  update public.friend_requests set status = 'cancelled', responded_at = now()
   where id = p_id and from_user = v_uid and status = 'pending';
  if not found then raise exception 'request_not_found'; end if;
end
$$;

create or replace function public.remove_friend(p_friend uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  delete from public.friendships where user_a = least(v_uid, p_friend) and user_b = greatest(v_uid, p_friend);
end
$$;

create or replace function public.block_user(p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  if p_user is null or p_user = v_uid then raise exception 'invalid_target'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'user_not_found'; end if;
  insert into public.user_blocks (blocker, blocked) values (v_uid, p_user) on conflict do nothing;
  delete from public.friendships where user_a = least(v_uid, p_user) and user_b = greatest(v_uid, p_user);
  update public.friend_requests set status = 'cancelled', responded_at = now()
   where status = 'pending' and ((from_user = v_uid and to_user = p_user) or (from_user = p_user and to_user = v_uid));
end
$$;

create or replace function public.unblock_user(p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  delete from public.user_blocks where blocker = v_uid and blocked = p_user;
end
$$;

create or replace function public.report_user(p_user uuid, p_match uuid, p_reason text)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  if p_user is null or p_user = v_uid then raise exception 'invalid_target'; end if;
  if char_length(v_reason) < 1 then raise exception 'reason_required'; end if;
  if (select count(*) from public.user_reports where reporter = v_uid and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'rate_limited';
  end if;
  insert into public.user_reports (reporter, reported, match_id, reason) values (v_uid, p_user, p_match, v_reason);
end
$$;

create or replace function public.search_users(p_query text)
returns table (id uuid, username text, display_name text, avatar text, level integer, relation text)
language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_q text := lower(btrim(coalesce(p_query, '')));
begin
  if char_length(v_q) < 2 then return; end if;
  v_q := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  return query
  select p.id, p.username, p.display_name, p.avatar, p.level,
         case
           when public.are_friends(v_uid, p.id) then 'friend'
           when exists (select 1 from public.friend_requests fr where fr.from_user = v_uid and fr.to_user = p.id and fr.status = 'pending') then 'pending_out'
           when exists (select 1 from public.friend_requests fr where fr.from_user = p.id and fr.to_user = v_uid and fr.status = 'pending') then 'pending_in'
           else 'none'
         end
  from public.profiles p
  where p.id <> v_uid
    and (lower(p.username) like v_q || '%' or lower(p.display_name) like v_q || '%')
    and not exists (select 1 from public.user_blocks b where b.blocker = p.id and b.blocked = v_uid)
  order by (lower(p.username) = lower(btrim(p_query))) desc, p.username
  limit 20;
end
$$;

create or replace function public.username_available(p_username text)
returns boolean language sql stable security definer set search_path = public, pg_temp as
$$ select p_username ~ '^[A-Za-z0-9_]{3,20}$'
          and not exists (select 1 from public.profiles where lower(username) = lower(p_username)) $$;

create or replace function public.list_friends()
returns table (friend_id uuid, username text, display_name text, avatar text, level integer,
               online boolean, last_active_at timestamptz, activity text,
               watch_session uuid, watch_match uuid)
language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  return query
  select p.id, p.username, p.display_name, p.avatar, p.level,
         coalesce(pp.online and pp.last_active_at > now() - interval '75 seconds', false) as is_online,
         pp.last_active_at,
         case when coalesce(pp.online and pp.last_active_at > now() - interval '75 seconds', false) then pp.activity end,
         (select s.id from public.game_sessions s
           where s.id = pp.session_id and s.status = 'active' and s.visibility in ('friends','public')
             and s.updated_at > now() - interval '3 minutes'),
         (select m.id from public.matches m
           where m.id = pp.match_id and m.status = 'playing' and m.allow_spectators)
  from public.friendships f
  join public.profiles p on p.id = case when f.user_a = v_uid then f.user_b else f.user_a end
  left join public.player_presence pp on pp.user_id = p.id
  where f.user_a = v_uid or f.user_b = v_uid
  order by is_online desc, p.username;
end
$$;

-- --------------------------------------------------------- achievements --
create or replace function public._grant(p_user uuid, p_code text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_xp integer; v_name text; v_n integer;
begin
  select xp, name into v_xp, v_name from public.achievements where code = p_code;
  if not found then return false; end if;
  insert into public.user_achievements (user_id, code) values (p_user, p_code) on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then return false; end if;
  update public.profiles set xp = xp + v_xp, level = public._level_for_xp(xp + v_xp) where id = p_user;
  perform public._notify(p_user, 'achievement', 'Achievement unlocked!', v_name, jsonb_build_object('code', p_code));
  return true;
end
$$;

create or replace function public._award(p_user uuid)
returns text[] language plpgsql security definer set search_path = public, pg_temp as
$$
declare p public.profiles%rowtype; r record; v_ok boolean; v_new text[] := '{}';
begin
  select * into p from public.profiles where id = p_user;
  for r in select a.code from public.achievements a
            where not exists (select 1 from public.user_achievements ua where ua.user_id = p_user and ua.code = a.code) loop
    v_ok := case r.code
      when 'reach_512'   then p.best_tile >= 512
      when 'reach_1024'  then p.best_tile >= 1024
      when 'first_2048'  then p.best_tile >= 2048
      when 'reach_4096'  then p.best_tile >= 4096
      when 'reach_8192'  then p.best_tile >= 8192
      when 'play_1'      then p.games_played >= 1
      when 'play_10'     then p.games_played >= 10
      when 'play_100'    then p.games_played >= 100
      when 'score_5000'  then p.best_score >= 5000
      when 'score_10000' then p.best_score >= 10000
      when 'score_25000' then p.best_score >= 25000
      when 'first_win'   then p.wins >= 1
      when 'win_10'      then p.wins >= 10
      when 'daily_5'     then p.daily_completed >= 5
      when 'streak_3'    then p.daily_streak >= 3
      else false end;
    if v_ok and public._grant(p_user, r.code) then v_new := v_new || r.code; end if;
  end loop;
  return v_new;
end
$$;

-- ============================================================================
-- Deterministic 2048 replay (must match js/game/engine.js exactly)
--   RNG: Park-Miller, st = st * 48271 mod 2147483647. Three draws are burned
--   after seeding. A spawn consumes exactly two draws:
--     1st -> index among empty cells (row-major), 2nd -> value (4 if %10==0)
-- ============================================================================
create or replace function public._g2048_spawn(inout g integer[], inout st bigint)
language plpgsql immutable as
$$
declare cnt integer := 0; i integer; r1 bigint; r2 bigint; pick integer; n integer := array_length(g, 1);
begin
  for i in 1..n loop if g[i] = 0 then cnt := cnt + 1; end if; end loop;
  if cnt = 0 then return; end if;
  st := (st * 48271) % 2147483647; r1 := st;
  st := (st * 48271) % 2147483647; r2 := st;
  pick := (r1 % cnt)::integer;
  for i in 1..n loop
    if g[i] = 0 then
      if pick = 0 then
        g[i] := case when r2 % 10 = 0 then 4 else 2 end;
        exit;
      end if;
      pick := pick - 1;
    end if;
  end loop;
end
$$;

create or replace function public._g2048_move(inout g integer[], p_n integer, p_dir text,
                                              out gained integer, out merges integer, out moved boolean)
language plpgsql immutable as
$$
declare
  k integer; j integer; v integer; oc integer; idx integer; nv integer;
  o integer[]; lk boolean[];
begin
  gained := 0; merges := 0; moved := false;
  for k in 0..p_n - 1 loop
    o := array_fill(0, array[p_n]);
    lk := array_fill(false, array[p_n]);
    oc := 0;
    for j in 0..p_n - 1 loop
      idx := case p_dir
        when 'L' then k * p_n + j + 1
        when 'R' then k * p_n + (p_n - 1 - j) + 1
        when 'U' then j * p_n + k + 1
        else (p_n - 1 - j) * p_n + k + 1 end;
      v := g[idx];
      if v = 0 then continue; end if;
      if oc > 0 and o[oc] = v and not lk[oc] then
        o[oc] := v * 2; lk[oc] := true; gained := gained + v * 2; merges := merges + 1;
      else
        oc := oc + 1; o[oc] := v; lk[oc] := false;
      end if;
    end loop;
    for j in 0..p_n - 1 loop
      idx := case p_dir
        when 'L' then k * p_n + j + 1
        when 'R' then k * p_n + (p_n - 1 - j) + 1
        when 'U' then j * p_n + k + 1
        else (p_n - 1 - j) * p_n + k + 1 end;
      nv := case when j < oc then o[j + 1] else 0 end;
      if g[idx] <> nv then moved := true; g[idx] := nv; end if;
    end loop;
  end loop;
end
$$;

create or replace function public.replay_2048(p_seed bigint, p_size integer, p_moves text)
returns table (valid boolean, score integer, max_tile integer, merges integer, moves integer, board integer[])
language plpgsql immutable as
$$
declare
  g integer[]; st bigint; i integer; d text; sc bigint := 0; mg integer := 0; mx integer := 0;
  r record; len integer := coalesce(length(p_moves), 0);
begin
  if p_size not between 4 and 6 or p_seed is null or p_seed < 1 or p_seed > 2147483646 or len > 20000
     or p_moves !~ '^[LRUD]*$' then
    return query select false, 0, 0, 0, 0, null::integer[];
    return;
  end if;
  g := array_fill(0, array[p_size * p_size]);
  st := p_seed % 2147483647;
  if st = 0 then st := 1; end if;
  for i in 1..3 loop st := (st * 48271) % 2147483647; end loop;
  select s.g, s.st into g, st from public._g2048_spawn(g, st) s;
  select s.g, s.st into g, st from public._g2048_spawn(g, st) s;
  for i in 1..len loop
    d := substr(p_moves, i, 1);
    select m.g, m.gained, m.merges, m.moved into r from public._g2048_move(g, p_size, d) m;
    if not r.moved then
      return query select false, 0, 0, 0, 0, null::integer[];
      return;
    end if;
    g := r.g; sc := sc + r.gained; mg := mg + r.merges;
    select s.g, s.st into g, st from public._g2048_spawn(g, st) s;
  end loop;
  select coalesce(max(x), 0) into mx from unnest(g) x;
  return query select true, least(sc, 2000000000)::integer, mx, mg, len, g;
end
$$;

-- ---------------------------------------------------------- solo scoring --
create or replace function public.get_daily_info()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_seed bigint := public.daily_seed((now() at time zone 'utc')::date);
  v_uid uuid := auth.uid();
  v_my integer; v_plays integer;
begin
  insert into public.daily_challenges (day, seed) values (v_day, v_seed) on conflict do nothing;
  select count(*) into v_plays from public.game_scores where mode = 'daily' and daily_day = v_day;
  if v_uid is not null then
    select score into v_my from public.game_scores where user_id = v_uid and mode = 'daily' and daily_day = v_day;
  end if;
  return jsonb_build_object('day', v_day, 'seed', v_seed, 'size', 4, 'played', v_my is not null,
                            'my_score', v_my, 'plays', v_plays);
end
$$;

create or replace function public.start_game_session(p_mode text, p_visibility text default 'friends')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user();
  v_size integer; v_dur integer; v_seed bigint; v_id uuid; v_act text;
  v_day date := (now() at time zone 'utc')::date;
begin
  case p_mode
    when 'classic' then v_size := 4; v_act := 'classic';
    when 'time60'  then v_size := 4; v_dur := 60;  v_act := 'time_attack';
    when 'time120' then v_size := 4; v_dur := 120; v_act := 'time_attack';
    when 'big5'    then v_size := 5; v_act := 'big_board';
    when 'big6'    then v_size := 6; v_act := 'big_board';
    when 'daily'   then v_size := 4; v_act := 'daily';
    else raise exception 'invalid_mode';
  end case;
  if p_visibility not in ('private','friends','public') then raise exception 'invalid_visibility'; end if;
  update public.game_sessions set status = 'abandoned', ended_at = now() where user_id = v_uid and status = 'active';
  if p_mode = 'daily' then
    if exists (select 1 from public.game_scores where user_id = v_uid and mode = 'daily' and daily_day = v_day) then
      raise exception 'daily_already_played';
    end if;
    insert into public.daily_challenges (day, seed) values (v_day, public.daily_seed(v_day)) on conflict do nothing;
    v_seed := public.daily_seed(v_day);
  else
    v_seed := public._rand_seed();
  end if;
  insert into public.game_sessions (user_id, mode, size, seed, duration_limit, visibility)
  values (v_uid, p_mode, v_size, v_seed, v_dur, p_visibility) returning id into v_id;
  perform public._set_presence(v_uid, true, v_act, v_id, null);
  return jsonb_build_object('id', v_id, 'seed', v_seed, 'size', v_size, 'duration_limit', v_dur, 'mode', p_mode);
end
$$;

create or replace function public.set_session_visibility(p_session uuid, p_visibility text)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  if p_visibility not in ('private','friends','public') then raise exception 'invalid_visibility'; end if;
  update public.game_sessions set visibility = p_visibility where id = p_session and user_id = v_uid and status = 'active';
end
$$;

create or replace function public.update_session_state(p_session uuid, p_board integer[], p_score integer, p_max integer, p_moves integer)
returns boolean language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); s public.game_sessions%rowtype;
begin
  select * into s from public.game_sessions where id = p_session and user_id = v_uid and status = 'active' for update;
  if not found then raise exception 'session_not_found'; end if;
  if p_board is null or array_length(p_board, 1) is distinct from s.size * s.size
     or exists (select 1 from unnest(p_board) x where x < 0 or x > 131072) then
    raise exception 'invalid_board';
  end if;
  if p_score < 0 or p_score > 100000000 or p_moves < 0 or p_moves > 100000 then raise exception 'invalid_state'; end if;
  if s.updated_at > now() - interval '60 milliseconds' then return false; end if;
  update public.game_sessions
     set board = p_board, score = p_score, max_tile = greatest(0, least(p_max, 131072)), moves = p_moves, updated_at = now()
   where id = p_session;
  update public.player_presence set last_active_at = now(), online = true where user_id = v_uid;
  return true;
end
$$;

create or replace function public.abandon_session(p_session uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  update public.game_sessions set status = 'abandoned', ended_at = now()
   where id = p_session and user_id = v_uid and status = 'active';
  perform public._set_presence(v_uid, true, 'idle', null, null);
end
$$;

create or replace function public.submit_score(p_session uuid, p_moves text, p_duration_ms integer default 0)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user();
  s public.game_sessions%rowtype;
  r record;
  v_elapsed numeric; v_xp integer; v_lvl integer; v_new text[]; v_day date; v_prev date; v_streak integer;
  v_moves text := coalesce(p_moves, '');
begin
  select * into s from public.game_sessions where id = p_session and user_id = v_uid for update;
  if not found then raise exception 'session_not_found'; end if;
  if s.status <> 'active' then raise exception 'session_closed'; end if;
  if char_length(v_moves) = 0 then
    update public.game_sessions set status = 'abandoned', ended_at = now() where id = s.id;
    perform public._set_presence(v_uid, true, 'idle', null, null);
    return jsonb_build_object('skipped', true);
  end if;
  v_elapsed := extract(epoch from (now() - s.started_at));
  if s.duration_limit is not null and v_elapsed > s.duration_limit + 20 then raise exception 'time_exceeded'; end if;
  if char_length(v_moves) > v_elapsed * 14 + 30 then raise exception 'too_fast'; end if;
  select * into r from public.replay_2048(s.seed, s.size, v_moves);
  if not r.valid then raise exception 'invalid_replay'; end if;

  v_day := case when s.mode = 'daily' then (s.started_at at time zone 'utc')::date end;
  insert into public.game_scores (user_id, session_id, mode, size, score, max_tile, moves, duration_ms, verified, daily_day)
  values (v_uid, s.id, s.mode, s.size, r.score, r.max_tile, r.moves, greatest(0, least(coalesce(p_duration_ms, 0), 86400000)), true, v_day);

  update public.game_sessions
     set status = 'finished', ended_at = now(), score = r.score, max_tile = r.max_tile, moves = r.moves, board = r.board, updated_at = now()
   where id = s.id;

  v_xp := 10 + least(r.score / 100, 400) + case when s.mode = 'daily' then 20 else 0 end;
  update public.profiles
     set games_played = games_played + 1,
         best_score = greatest(best_score, r.score),
         best_tile = greatest(best_tile, r.max_tile),
         daily_completed = daily_completed + case when s.mode = 'daily' then 1 else 0 end,
         xp = xp + v_xp,
         level = public._level_for_xp(xp + v_xp)
   where id = v_uid;
  v_new := public._award(v_uid);
  perform public._set_presence(v_uid, true, 'idle', null, null);
  select level into v_lvl from public.profiles where id = v_uid;
  return jsonb_build_object('score', r.score, 'max_tile', r.max_tile, 'moves', r.moves, 'xp_gained', v_xp,
                            'level', v_lvl, 'new_achievements', to_jsonb(v_new));
end
$$;

create or replace function public.claim_daily_reward()
returns jsonb language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user();
  v_today date := (now() at time zone 'utc')::date;
  p public.profiles%rowtype; v_streak integer; v_xp integer;
begin
  select * into p from public.profiles where id = v_uid for update;
  if p.last_daily_reward = v_today then raise exception 'already_claimed'; end if;
  v_streak := case when p.last_daily_reward = v_today - 1 then p.daily_streak + 1 else 1 end;
  v_xp := 20 + least(v_streak, 7) * 5;
  update public.profiles set last_daily_reward = v_today, daily_streak = v_streak,
         xp = xp + v_xp, level = public._level_for_xp(xp + v_xp) where id = v_uid;
  perform public._award(v_uid);
  return jsonb_build_object('xp', v_xp, 'streak', v_streak);
end
$$;

-- ----------------------------------------------------------- leaderboard --
create or replace function public.get_leaderboard(p_scope text default 'all', p_mode text default 'all',
                                                  p_friends boolean default false, p_limit integer default 50)
returns table (rank integer, user_id uuid, username text, display_name text, avatar text, level integer,
               best_score integer, best_tile integer, games_played integer, achievements integer, achieved_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare v_from timestamptz; v_uid uuid := auth.uid(); v_lim integer := greatest(1, least(coalesce(p_limit, 50), 100));
begin
  if p_scope not in ('all','week','day') then raise exception 'invalid_scope'; end if;
  if p_mode not in ('all','classic','time60','time120','big5','big6','daily','versus') then raise exception 'invalid_mode'; end if;
  if p_friends and v_uid is null then raise exception 'not_authenticated'; end if;
  v_from := case p_scope when 'week' then date_trunc('week', now()) when 'day' then date_trunc('day', now())
                         else '-infinity'::timestamptz end;
  return query
  with best as (
    select distinct on (gs.user_id) gs.user_id as uid, gs.score as sc, gs.max_tile as mt, gs.created_at as at
      from public.game_scores gs
     where gs.verified and gs.created_at >= v_from
       and (case when p_mode = 'all' then gs.mode <> 'versus' else gs.mode = p_mode end)
       and (not p_friends or gs.user_id = v_uid or public.are_friends(gs.user_id, v_uid))
     order by gs.user_id, gs.score desc, gs.created_at asc
  )
  select (row_number() over (order by b.sc desc, b.at asc))::integer, p.id, p.username, p.display_name, p.avatar, p.level,
         b.sc, b.mt, p.games_played,
         (select count(*)::integer from public.user_achievements ua where ua.user_id = p.id),
         b.at
    from best b join public.profiles p on p.id = b.uid
   order by b.sc desc, b.at asc
   limit v_lim;
end
$$;

-- ============================================================================
-- MULTIPLAYER
-- ============================================================================
create or replace function public._new_room_code()
returns text language plpgsql volatile as
$$
declare v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; v_code text; i integer;
begin
  loop
    v_code := '';
    for i in 1..6 loop v_code := v_code || substr(v_chars, 1 + floor(random() * 32)::integer, 1); end loop;
    exit when not exists (select 1 from public.matches m where m.room_code = v_code and m.status in ('waiting','lobby','countdown','playing'));
  end loop;
  return v_code;
end
$$;

create or replace function public._in_active_match(p_user uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as
$$ select m.id from public.match_players mp join public.matches m on m.id = mp.match_id
    where mp.user_id = p_user and m.status in ('waiting','lobby','countdown','playing')
    order by m.created_at desc limit 1 $$;

-- finalise a player's result by replaying their stored log against the match seed
create or replace function public._finalize_player(p_match uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare m public.matches%rowtype; v_log text; r record; v_cap numeric;
begin
  select * into m from public.matches where id = p_match;
  select move_log into v_log from public.match_logs where match_id = p_match and user_id = p_user;
  v_log := coalesce(v_log, '');
  v_cap := (m.duration_sec + 8) * 14 + 30;
  if char_length(v_log) > v_cap then v_log := left(v_log, v_cap::integer); end if;
  select * into r from public.replay_2048(m.seed, m.size, v_log);
  if not r.valid then
    -- try to salvage the longest valid prefix (client may have a stale tail); otherwise zero.
    select * into r from public.replay_2048(m.seed, m.size, '');
    update public.match_players set score = 0, max_tile = r.max_tile, moves = 0, board = r.board, finished = true, verified = false
     where match_id = p_match and user_id = p_user;
  else
    update public.match_players set score = r.score, max_tile = r.max_tile, moves = r.moves, board = r.board,
           finished = true, verified = true
     where match_id = p_match and user_id = p_user;
  end if;
end
$$;

create or replace function public._finalize_match(p_match uuid, p_reason text, p_forfeiter uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  m public.matches%rowtype; pl record; a record; b record; v_winner uuid; v_xp integer; v_res text; v_name text;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or m.status not in ('playing','countdown') then return; end if;
  for pl in select user_id from public.match_players where match_id = p_match and not finished loop
    perform public._finalize_player(p_match, pl.user_id);
  end loop;

  select * into a from public.match_players where match_id = p_match order by joined_at, user_id limit 1;
  select * into b from public.match_players where match_id = p_match order by joined_at desc, user_id desc limit 1;
  if a.user_id = b.user_id then b := null; end if;

  if p_forfeiter is not null then
    v_winner := (select user_id from public.match_players where match_id = p_match and user_id <> p_forfeiter limit 1);
  elsif b.user_id is null then
    v_winner := a.user_id;
  elsif a.score > b.score then v_winner := a.user_id;
  elsif b.score > a.score then v_winner := b.user_id;
  else v_winner := null; end if;

  update public.matches set status = 'finished', winner_id = v_winner, finished_at = now(), end_reason = p_reason where id = p_match;

  for pl in select * from public.match_players where match_id = p_match loop
    v_res := case when p_forfeiter = pl.user_id then 'forfeit'
                  when v_winner is null then 'draw'
                  when v_winner = pl.user_id then 'win' else 'loss' end;
    update public.match_players set result = v_res where match_id = p_match and user_id = pl.user_id;
    v_xp := case v_res when 'win' then 40 when 'draw' then 20 else 15 end + least(pl.score / 100, 100);
    update public.profiles
       set wins = wins + (v_res = 'win')::integer,
           losses = losses + (v_res in ('loss','forfeit'))::integer,
           draws = draws + (v_res = 'draw')::integer,
           games_played = games_played + 1,
           best_score = greatest(best_score, case when pl.verified then pl.score else 0 end),
           best_tile = greatest(best_tile, case when pl.verified then pl.max_tile else 0 end),
           xp = xp + v_xp, level = public._level_for_xp(xp + v_xp)
     where id = pl.user_id;
    if pl.verified then
      insert into public.game_scores (user_id, match_id, mode, size, score, max_tile, moves, duration_ms, verified)
      values (pl.user_id, p_match, 'versus', m.size, pl.score, pl.max_tile, pl.moves, m.duration_sec * 1000, true);
    end if;
    perform public._set_presence(pl.user_id, true, 'idle', null, null);
  end loop;

  if v_winner is not null and p_forfeiter is distinct from v_winner then
    if public.are_friends(v_winner, (select user_id from public.match_players where match_id = p_match and user_id <> v_winner limit 1)) then
      perform public._grant(v_winner, 'beat_friend');
    end if;
  end if;
  for pl in select user_id from public.match_players where match_id = p_match loop
    perform public._award(pl.user_id);
  end loop;
end
$$;

create or replace function public._cleanup_matches()
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare r record;
begin
  update public.matches set status = 'cancelled', finished_at = now(), end_reason = 'abandoned'
   where (status in ('waiting','lobby') and created_at < now() - interval '15 minutes')
      or (status = 'countdown' and starts_at < now() - interval '5 minutes');
  for r in select id from public.matches where status = 'playing' and ends_at < now() - interval '2 minutes' loop
    perform public._finalize_match(r.id, 'time');
  end loop;
end
$$;

create or replace function public._create_match(p_user uuid, p_kind text, p_private boolean, p_size integer,
                                                p_duration integer, p_invited uuid, p_spectators boolean, p_rematch uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_id uuid;
begin
  if p_size not between 4 and 6 then raise exception 'invalid_size'; end if;
  if p_duration not in (60, 120, 180) then raise exception 'invalid_duration'; end if;
  insert into public.matches (room_code, kind, is_private, size, duration_sec, seed, host_id, invited_user, allow_spectators, rematch_of)
  values (public._new_room_code(), p_kind, p_private, p_size, p_duration, public._rand_seed(), p_user, p_invited, p_spectators, p_rematch)
  returning id into v_id;
  insert into public.match_players (match_id, user_id) values (v_id, p_user);
  insert into public.match_logs (match_id, user_id) values (v_id, p_user);
  perform public._set_presence(p_user, true, 'match', null, v_id);
  return v_id;
end
$$;

create or replace function public._join_match(p_user uuid, p_match uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare m public.matches%rowtype; v_name text;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or m.status <> 'waiting' then raise exception 'room_unavailable'; end if;
  if m.host_id = p_user then raise exception 'cannot_join_own_room'; end if;
  if m.invited_user is not null and m.invited_user <> p_user then raise exception 'room_unavailable'; end if;
  if public._is_blocked(m.host_id, p_user) then raise exception 'blocked'; end if;
  if public._in_active_match(p_user) is not null then raise exception 'already_in_match'; end if;
  insert into public.match_players (match_id, user_id) values (p_match, p_user);
  insert into public.match_logs (match_id, user_id) values (p_match, p_user);
  update public.matches set status = 'lobby' where id = p_match;
  perform public._set_presence(p_user, true, 'match', null, p_match);
  select display_name into v_name from public.profiles where id = p_user;
  perform public._notify(m.host_id, 'system', 'Opponent joined', v_name || ' joined your room.', jsonb_build_object('match_id', p_match));
end
$$;

create or replace function public.create_room(p_private boolean default true, p_size integer default 4,
                                              p_duration integer default 120, p_spectators boolean default true)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  perform public._cleanup_matches();
  if public._in_active_match(v_uid) is not null then raise exception 'already_in_match'; end if;
  return public._create_match(v_uid, 'room', p_private, p_size, p_duration, null, p_spectators, null);
end
$$;

create or replace function public.join_room(p_code text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_id uuid; v_code text := upper(btrim(coalesce(p_code, '')));
begin
  perform public._cleanup_matches();
  if v_code !~ '^[A-Z0-9]{6}$' then raise exception 'invalid_code'; end if;
  select id into v_id from public.matches where room_code = v_code and status = 'waiting';
  if not found then raise exception 'room_unavailable'; end if;
  perform public._join_match(v_uid, v_id);
  return v_id;
end
$$;

create or replace function public.quick_match(p_size integer default 4, p_duration integer default 120)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_id uuid;
begin
  perform public._cleanup_matches();
  if public._in_active_match(v_uid) is not null then raise exception 'already_in_match'; end if;
  select m.id into v_id from public.matches m
   where m.kind = 'quick' and m.status = 'waiting' and not m.is_private
     and m.size = p_size and m.duration_sec = p_duration and m.host_id <> v_uid
     and not public._is_blocked(m.host_id, v_uid)
     and exists (select 1 from public.player_presence pp
                  where pp.user_id = m.host_id and pp.online and pp.last_active_at > now() - interval '90 seconds')
   order by m.created_at limit 1 for update skip locked;
  if found then
    perform public._join_match(v_uid, v_id);
    return v_id;
  end if;
  return public._create_match(v_uid, 'quick', false, p_size, p_duration, null, true, null);
end
$$;

create or replace function public.invite_friend(p_friend uuid, p_size integer default 4,
                                                p_duration integer default 120, p_spectators boolean default true)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_id uuid; v_name text; v_code text;
begin
  perform public._cleanup_matches();
  if not public.are_friends(v_uid, p_friend) then raise exception 'not_friends'; end if;
  if public._in_active_match(v_uid) is not null then raise exception 'already_in_match'; end if;
  if (select count(*) from public.player_notifications where user_id = p_friend and type = 'match_invite'
        and created_at > now() - interval '1 minute' and (data ->> 'from')::uuid = v_uid) >= 1 then
    raise exception 'rate_limited';
  end if;
  v_id := public._create_match(v_uid, 'invite', true, p_size, p_duration, p_friend, p_spectators, null);
  select display_name into v_name from public.profiles where id = v_uid;
  select room_code into v_code from public.matches where id = v_id;
  perform public._notify(p_friend, 'match_invite', 'Match invitation', v_name || ' challenged you to a match!',
                         jsonb_build_object('match_id', v_id, 'from', v_uid));
  return v_id;
end
$$;

create or replace function public.accept_invite(p_match uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  perform public._cleanup_matches();
  if not exists (select 1 from public.matches where id = p_match and invited_user = v_uid and status = 'waiting') then
    raise exception 'room_unavailable';
  end if;
  perform public._join_match(v_uid, p_match);
  return p_match;
end
$$;

create or replace function public.reject_invite(p_match uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_name text;
begin
  select * into m from public.matches where id = p_match and invited_user = v_uid and status = 'waiting' for update;
  if not found then raise exception 'room_unavailable'; end if;
  update public.matches set status = 'cancelled', finished_at = now(), end_reason = 'abandoned' where id = p_match;
  select display_name into v_name from public.profiles where id = v_uid;
  perform public._notify(m.host_id, 'invite_rejected', 'Invitation declined', v_name || ' declined your invitation.',
                         jsonb_build_object('match_id', p_match));
  perform public._set_presence(m.host_id, true, 'idle', null, null);
end
$$;

create or replace function public.set_ready(p_match uuid, p_ready boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_ready integer; v_count integer;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid) then
    raise exception 'match_not_found';
  end if;
  if m.status <> 'lobby' then raise exception 'invalid_state'; end if;
  update public.match_players set ready = p_ready where match_id = p_match and user_id = v_uid;
  select count(*), count(*) filter (where ready) into v_count, v_ready from public.match_players where match_id = p_match;
  if v_count = 2 and v_ready = 2 then
    update public.matches set status = 'countdown', starts_at = now() + interval '4 seconds',
           ends_at = now() + interval '4 seconds' + (duration_sec || ' seconds')::interval
     where id = p_match;
  end if;
end
$$;

create or replace function public.leave_match(p_match uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_other uuid;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid) then
    raise exception 'match_not_found';
  end if;
  if m.status in ('finished','cancelled') then
    perform public._set_presence(v_uid, true, 'idle', null, null);
    return;
  end if;
  if m.status = 'playing' then
    perform public._finalize_match(p_match, 'forfeit', v_uid);
  elsif m.status = 'countdown' then
    update public.matches set status = 'lobby', starts_at = null, ends_at = null where id = p_match;
    update public.match_players set ready = false where match_id = p_match;
    delete from public.match_players where match_id = p_match and user_id = v_uid;
    delete from public.match_logs where match_id = p_match and user_id = v_uid;
    update public.matches set status = case when host_id = v_uid then 'cancelled' else 'waiting' end where id = p_match;
  else
    if m.host_id = v_uid then
      update public.matches set status = 'cancelled', finished_at = now(), end_reason = 'abandoned' where id = p_match;
    else
      delete from public.match_players where match_id = p_match and user_id = v_uid;
      delete from public.match_logs where match_id = p_match and user_id = v_uid;
      update public.match_players set ready = false where match_id = p_match;
      update public.matches set status = 'waiting' where id = p_match;
    end if;
  end if;
  perform public._set_presence(v_uid, true, 'idle', null, null);
end
$$;

-- Idempotent state machine driver; any participant client may call it.
create or replace function public.advance_match(p_match uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_stale uuid; v_alive integer;
begin
  select * into m from public.matches where id = p_match for update;
  if not found or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid) then
    raise exception 'match_not_found';
  end if;
  if m.status = 'countdown' and now() >= m.starts_at then
    update public.matches set status = 'playing' where id = p_match;
    update public.match_players set last_seen = now(), ready = true where match_id = p_match;
    update public.player_presence set activity = 'versus' where match_id = p_match;
    return 'playing';
  end if;
  if m.status = 'playing' then
    update public.match_players set last_seen = now() where match_id = p_match and user_id = v_uid;
    if now() >= m.ends_at + interval '2 seconds' then
      perform public._finalize_match(p_match, 'time');
    elsif not exists (select 1 from public.match_players where match_id = p_match and not finished) then
      perform public._finalize_match(p_match, 'completed');
    else
      select user_id into v_stale from public.match_players
       where match_id = p_match and not finished and last_seen < now() - interval '30 seconds' limit 1;
      if v_stale is not null and v_stale <> v_uid then
        perform public._finalize_match(p_match, 'forfeit', v_stale);
      end if;
    end if;
  end if;
  return (select status from public.matches where id = p_match);
end
$$;

create or replace function public.report_match_state(p_match uuid, p_log text, p_score integer, p_max integer, p_board integer[])
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_log text := coalesce(p_log, '');
begin
  select * into m from public.matches where id = p_match;
  if not found or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid and not finished) then
    raise exception 'match_not_found';
  end if;
  if m.status <> 'playing' or now() < m.starts_at - interval '1 second' or now() > m.ends_at + interval '3 seconds' then
    raise exception 'invalid_state';
  end if;
  if v_log !~ '^[LRUD]*$' or char_length(v_log) > (m.duration_sec + 8) * 14 + 30 then raise exception 'invalid_log'; end if;
  if p_board is null or array_length(p_board, 1) is distinct from m.size * m.size
     or exists (select 1 from unnest(p_board) x where x < 0 or x > 131072) then raise exception 'invalid_board'; end if;
  if p_score < 0 or p_score > 100000000 then raise exception 'invalid_state'; end if;
  update public.match_logs set move_log = v_log where match_id = p_match and user_id = v_uid;
  update public.match_players
     set score = p_score, max_tile = greatest(0, least(p_max, 131072)), moves = char_length(v_log), board = p_board, last_seen = now()
   where match_id = p_match and user_id = v_uid;
end
$$;

create or replace function public.finish_my_game(p_match uuid, p_log text)
returns void language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_log text := coalesce(p_log, '');
begin
  select * into m from public.matches where id = p_match for update;
  if not found or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid) then
    raise exception 'match_not_found';
  end if;
  if m.status <> 'playing' then return; end if;
  if v_log !~ '^[LRUD]*$' then raise exception 'invalid_log'; end if;
  update public.match_logs set move_log = left(v_log, (m.duration_sec + 8) * 14 + 30) where match_id = p_match and user_id = v_uid;
  perform public._finalize_player(p_match, v_uid);
  if not exists (select 1 from public.match_players where match_id = p_match and not finished) then
    perform public._finalize_match(p_match, 'completed');
  elsif now() >= m.ends_at then
    perform public._finalize_match(p_match, 'time');
  end if;
end
$$;

create or replace function public.request_rematch(p_match uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); m public.matches%rowtype; v_open uuid; v_other uuid; v_id uuid; v_name text;
begin
  select * into m from public.matches where id = p_match;
  if not found or m.status <> 'finished' or not exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid) then
    raise exception 'match_not_found';
  end if;
  select user_id into v_other from public.match_players where match_id = p_match and user_id <> v_uid limit 1;
  if v_other is null or public._is_blocked(v_uid, v_other) then raise exception 'blocked'; end if;
  select id into v_open from public.matches where rematch_of = p_match and status = 'waiting';
  if v_open is not null then
    if (select host_id from public.matches where id = v_open) = v_uid then return v_open; end if;
    perform public._join_match(v_uid, v_open);
    return v_open;
  end if;
  if public._in_active_match(v_uid) is not null then raise exception 'already_in_match'; end if;
  v_id := public._create_match(v_uid, 'rematch', true, m.size, m.duration_sec, v_other, m.allow_spectators, p_match);
  select display_name into v_name from public.profiles where id = v_uid;
  perform public._notify(v_other, 'rematch', 'Rematch requested', v_name || ' wants a rematch!',
                         jsonb_build_object('match_id', v_id, 'from', v_uid));
  return v_id;
end
$$;

create or replace function public.my_active_match()
returns uuid language plpgsql security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user(); v_id uuid;
begin
  perform public._cleanup_matches();
  v_id := public._in_active_match(v_uid);
  if v_id is not null then perform public.advance_match(v_id); v_id := public._in_active_match(v_uid); end if;
  return v_id;
end
$$;

create or replace function public.get_match(p_match uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare m public.matches%rowtype; v_uid uuid := public._require_user(); v_part boolean; v_players jsonb;
begin
  if not public.can_view_match(p_match) then raise exception 'match_not_found'; end if;
  select * into m from public.matches where id = p_match;
  v_part := exists (select 1 from public.match_players where match_id = p_match and user_id = v_uid);
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', mp.user_id, 'username', p.username, 'display_name', p.display_name, 'avatar', p.avatar, 'level', p.level,
           'ready', mp.ready, 'score', mp.score, 'max_tile', mp.max_tile, 'moves', mp.moves, 'board', mp.board,
           'finished', mp.finished, 'verified', mp.verified, 'result', mp.result, 'last_seen', mp.last_seen)
         order by mp.joined_at, mp.user_id), '[]'::jsonb)
    into v_players
    from public.match_players mp join public.profiles p on p.id = mp.user_id where mp.match_id = p_match;
  return jsonb_build_object(
    'id', m.id, 'room_code', case when v_part then m.room_code end, 'kind', m.kind, 'status', m.status,
    'size', m.size, 'duration_sec', m.duration_sec,
    'seed', case when m.status in ('countdown','playing','finished') and v_part then m.seed end,
    'starts_at', m.starts_at, 'ends_at', m.ends_at, 'host_id', m.host_id, 'winner_id', m.winner_id,
    'invited_user', m.invited_user, 'end_reason', m.end_reason, 'allow_spectators', m.allow_spectators,
    'rematch_of', m.rematch_of, 'is_participant', v_part, 'server_now', now(), 'players', v_players,
    'my_log', case when v_part then (select ml.move_log from public.match_logs ml where ml.match_id = p_match and ml.user_id = v_uid) end);
end
$$;

create or replace function public.get_match_history(p_limit integer default 20)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as
$$
declare v_uid uuid := public._require_user();
begin
  return coalesce((
    select jsonb_agg(row_to_json(t)) from (
      select m.id, m.finished_at, m.size, m.duration_sec, m.end_reason, me.result, me.score as my_score,
             op.score as opp_score, pr.username as opp_username, pr.avatar as opp_avatar, pr.display_name as opp_name
        from public.match_players me
        join public.matches m on m.id = me.match_id and m.status = 'finished'
        left join public.match_players op on op.match_id = m.id and op.user_id <> me.user_id
        left join public.profiles pr on pr.id = op.user_id
       where me.user_id = v_uid
       order by m.finished_at desc
       limit greatest(1, least(coalesce(p_limit, 20), 50))
    ) t), '[]'::jsonb);
end
$$;

-- --------------------------------------------------------------- chat --
create or replace function public.send_match_message(p_match uuid, p_kind text, p_body text)
returns bigint language plpgsql security definer set search_path = public, pg_temp as
$$
declare
  v_uid uuid := public._require_user(); m public.matches%rowtype; v_body text; v_id bigint;
  v_emojis text[] := array['😂','🔥','😎','😭','👏','❤️','💀','🚀'];
  v_quick  text[] := array['GG!','Nice!','Almost!','Amazing!','You''re good!','Let''s go!','Rematch?'];
begin
  if not public.can_view_match(p_match) then raise exception 'match_not_found'; end if;
  select * into m from public.matches where id = p_match;
  if m.status = 'cancelled' then raise exception 'invalid_state'; end if;
  v_body := btrim(regexp_replace(coalesce(p_body, ''), '[[:cntrl:]]', '', 'g'));
  if p_kind = 'emoji' then
    if not (v_body = any (v_emojis)) then raise exception 'invalid_message'; end if;
  elsif p_kind = 'quick' then
    if not (v_body = any (v_quick)) then raise exception 'invalid_message'; end if;
  elsif p_kind = 'text' then
    if char_length(v_body) < 1 or char_length(v_body) > 200 then raise exception 'invalid_message'; end if;
  else
    raise exception 'invalid_message';
  end if;
  if (select count(*) from public.match_messages where user_id = v_uid and created_at > now() - interval '5 seconds') >= 5 then
    raise exception 'rate_limited';
  end if;
  insert into public.match_messages (match_id, user_id, kind, body) values (p_match, v_uid, p_kind, v_body) returning id into v_id;
  return v_id;
end
$$;

-- --------------------------------------------------------- privilege setup --
-- Lock everything down, then grant only the public API.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.are_friends(uuid, uuid), public.can_view_session(uuid), public.can_view_match(uuid)
  to authenticated;

grant execute on function
  public.heartbeat(text, uuid, uuid), public.go_offline(),
  public.send_friend_request(uuid), public.respond_friend_request(uuid, boolean), public.cancel_friend_request(uuid),
  public.remove_friend(uuid), public.block_user(uuid), public.unblock_user(uuid), public.report_user(uuid, uuid, text),
  public.search_users(text), public.list_friends(),
  public.start_game_session(text, text), public.set_session_visibility(uuid, text),
  public.update_session_state(uuid, integer[], integer, integer, integer), public.abandon_session(uuid),
  public.submit_score(uuid, text, integer), public.claim_daily_reward(),
  public.create_room(boolean, integer, integer, boolean), public.join_room(text), public.quick_match(integer, integer),
  public.invite_friend(uuid, integer, integer, boolean), public.accept_invite(uuid), public.reject_invite(uuid),
  public.set_ready(uuid, boolean), public.leave_match(uuid), public.advance_match(uuid),
  public.report_match_state(uuid, text, integer, integer, integer[]), public.finish_my_game(uuid, text),
  public.request_rematch(uuid), public.my_active_match(), public.get_match(uuid), public.get_match_history(integer),
  public.send_match_message(uuid, text, text)
  to authenticated;

grant execute on function
  public.get_leaderboard(text, text, boolean, integer), public.get_daily_info(), public.username_available(text)
  to anon, authenticated;
