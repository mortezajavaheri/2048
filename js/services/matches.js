// Multiplayer match API + realtime subscription. All state transitions happen server-side (see functions.sql).
import { rpc, getClient, query } from './supabase.js';

export const quickMatch = (size = 4, duration = 120) => rpc('quick_match', { p_size: size, p_duration: duration });
export const createRoom = (isPrivate = true, size = 4, duration = 120, spectators = true) =>
  rpc('create_room', { p_private: isPrivate, p_size: size, p_duration: duration, p_spectators: spectators });
export const joinRoom = (code) => rpc('join_room', { p_code: code });
export const inviteFriend = (friendId, size = 4, duration = 120, spectators = true) =>
  rpc('invite_friend', { p_friend: friendId, p_size: size, p_duration: duration, p_spectators: spectators });
export const acceptInvite = (id) => rpc('accept_invite', { p_match: id });
export const rejectInvite = (id) => rpc('reject_invite', { p_match: id });
export const setReady = (id, ready) => rpc('set_ready', { p_match: id, p_ready: ready });
export const leaveMatch = (id) => rpc('leave_match', { p_match: id });
export const advanceMatch = (id) => rpc('advance_match', { p_match: id });
export const reportState = (id, log, score, max, board) =>
  rpc('report_match_state', { p_match: id, p_log: log, p_score: score, p_max: max, p_board: board.map((v) => Math.max(0, v)) });
export const finishMyGame = (id, log) => rpc('finish_my_game', { p_match: id, p_log: log });
export const requestRematch = (id) => rpc('request_rematch', { p_match: id });
export const myActiveMatch = () => rpc('my_active_match');
export const getMatch = (id) => rpc('get_match', { p_match: id });
export const getMatchHistory = (limit = 20) => rpc('get_match_history', { p_limit: limit });

/** Subscribes to every change of a match (state, players, chat). `onChange` receives a hint string. */
export async function subscribeMatch(id, { onState, onMessage, onStatus }) {
  const c = await getClient();
  if (!c) return () => {};
  const ch = c.channel('match:' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', filter: `id=eq.${id}` }, () => onState?.('match'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'match_players', filter: `match_id=eq.${id}` }, () => onState?.('players'))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'match_messages', filter: `match_id=eq.${id}` }, (p) => onMessage?.(p.new))
    .subscribe((status) => onStatus?.(status));
  return () => ch.unsubscribe();
}

export async function listMessages(matchId) {
  return query((c) => c.from('match_messages').select('id,user_id,kind,body,created_at').eq('match_id', matchId).order('id', { ascending: true }).limit(200));
}

export const sendMessage = (matchId, kind, body) => rpc('send_match_message', { p_match: matchId, p_kind: kind, p_body: body });

export const EMOJIS = ['😂', '🔥', '😎', '😭', '👏', '❤️', '💀', '🚀'];
export const QUICK_MESSAGES = ['GG!', 'Nice!', 'Almost!', 'Amazing!', "You're good!", "Let's go!", 'Rematch?'];
