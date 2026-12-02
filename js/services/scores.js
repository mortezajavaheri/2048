// Online solo sessions: server-issued seeds, live board for spectators, verified score submission, leaderboards.
import { rpc, getClient, query } from './supabase.js';
import { auth } from './auth.js';
import { CONFIG } from '../config.js';
import { throttleTrailing } from '../utils/dom.js';

export const startSession = (mode, visibility) => rpc('start_game_session', { p_mode: mode, p_visibility: visibility });
export const setVisibility = (id, v) => rpc('set_session_visibility', { p_session: id, p_visibility: v });
export const abandonSession = (id) => rpc('abandon_session', { p_session: id });
export const submitScore = (id, moves, durationMs) => rpc('submit_score', { p_session: id, p_moves: moves, p_duration_ms: Math.round(durationMs) });
export const getDailyInfo = () => rpc('get_daily_info');
export const claimDailyRewardOnline = () => rpc('claim_daily_reward');
export const getLeaderboard = ({ scope = 'all', mode = 'all', friends = false, limit = 50 } = {}) =>
  rpc('get_leaderboard', { p_scope: scope, p_mode: mode, p_friends: friends, p_limit: limit });

/** Returns a throttled function that publishes the live board for spectators. */
export function makeStatePusher(sessionId) {
  const push = throttleTrailing((game) => {
    rpc('update_session_state', {
      p_session: sessionId, p_board: game.grid.map((v) => Math.max(0, v)), p_score: game.score, p_max: game.maxTile, p_moves: game.moves.length,
    }).catch(() => {});
  }, CONFIG.SESSION_PUSH_MS);
  return push;
}

export async function getSession(id) {
  const rows = await query((c) => c.from('game_sessions').select('*').eq('id', id).limit(1));
  return rows?.[0] || null;
}

export async function subscribeSession(id, onChange) {
  const c = await getClient();
  if (!c) return () => {};
  const ch = c.channel('session:' + id)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'game_sessions', filter: `id=eq.${id}` }, (p) => onChange(p.new))
    .subscribe();
  return () => ch.unsubscribe();
}

export async function subscribeScores(onInsert) {
  const c = await getClient();
  if (!c || !auth.user) return () => {};
  const ch = c.channel('scores-feed')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'game_scores' }, onInsert)
    .subscribe();
  return () => ch.unsubscribe();
}

export async function myOnlineAchievements() {
  if (!auth.user) return [];
  return query((c) => c.from('user_achievements').select('code,unlocked_at').eq('user_id', auth.user.id));
}
