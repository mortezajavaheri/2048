// Friends, requests, blocking, reporting.
import { rpc, query } from './supabase.js';
import { auth } from './auth.js';

export const searchUsers = (q) => rpc('search_users', { p_query: q });
export const listFriends = () => rpc('list_friends');
export const sendRequest = (userId) => rpc('send_friend_request', { p_to: userId });
export const respondRequest = (id, accept) => rpc('respond_friend_request', { p_id: id, p_accept: accept });
export const cancelRequest = (id) => rpc('cancel_friend_request', { p_id: id });
export const removeFriend = (userId) => rpc('remove_friend', { p_friend: userId });
export const blockUser = (userId) => rpc('block_user', { p_user: userId });
export const unblockUser = (userId) => rpc('unblock_user', { p_user: userId });
export const reportUser = (userId, matchId, reason) => rpc('report_user', { p_user: userId, p_match: matchId || null, p_reason: reason });

async function profilesById(ids) {
  if (!ids.length) return new Map();
  const rows = await query((c) => c.from('profiles').select('id,username,display_name,avatar,level').in('id', ids));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function listRequests() {
  const rows = await query((c) => c.from('friend_requests').select('id,from_user,to_user,created_at').eq('status', 'pending').order('created_at', { ascending: false }));
  const ids = [...new Set(rows.flatMap((r) => [r.from_user, r.to_user]).filter((i) => i !== auth.user.id))];
  const map = await profilesById(ids);
  return {
    incoming: rows.filter((r) => r.to_user === auth.user.id).map((r) => ({ ...r, user: map.get(r.from_user) })),
    outgoing: rows.filter((r) => r.from_user === auth.user.id).map((r) => ({ ...r, user: map.get(r.to_user) })),
  };
}

export async function listBlocked() {
  const rows = await query((c) => c.from('user_blocks').select('blocked,created_at'));
  const map = await profilesById(rows.map((r) => r.blocked));
  return rows.map((r) => map.get(r.blocked)).filter(Boolean);
}

export async function getProfile(id) {
  const rows = await query((c) => c.from('profiles').select('*').eq('id', id).limit(1));
  return rows?.[0] || null;
}

export async function getUserAchievements(id) {
  return query((c) => c.from('user_achievements').select('code,unlocked_at').eq('user_id', id));
}
