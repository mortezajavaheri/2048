// Player notifications (friend requests, match invites, achievements) with realtime delivery.
import { getClient, query } from './supabase.js';
import { auth } from './auth.js';
import { bus } from '../utils/bus.js';

let channel = null;
export const notes = { list: [] };

export async function loadNotifications() {
  if (!auth.user) { notes.list = []; bus.emit('notes', notes.list); return []; }
  try {
    notes.list = await query((c) => c.from('player_notifications').select('*').order('created_at', { ascending: false }).limit(30));
  } catch { notes.list = []; }
  bus.emit('notes', notes.list);
  return notes.list;
}

export async function markRead(ids) {
  const c = await getClient();
  if (!c || !ids.length) return;
  await c.from('player_notifications').update({ read: true }).in('id', ids);
  notes.list.forEach((n) => { if (ids.includes(n.id)) n.read = true; });
  bus.emit('notes', notes.list);
}

export async function dismiss(id) {
  const c = await getClient();
  await c?.from('player_notifications').delete().eq('id', id);
  notes.list = notes.list.filter((n) => n.id !== id);
  bus.emit('notes', notes.list);
}

async function subscribe() {
  if (channel) return;
  const c = await getClient();
  if (!c || !auth.user) return;
  channel = c.channel('notes:' + auth.user.id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'player_notifications', filter: `user_id=eq.${auth.user.id}` }, (p) => {
      notes.list = [p.new, ...notes.list].slice(0, 30);
      bus.emit('notes', notes.list);
      bus.emit('note-new', p.new);
    })
    .subscribe();
}

bus.on('auth', () => {
  if (auth.user) { loadNotifications(); subscribe(); } else { channel?.unsubscribe(); channel = null; notes.list = []; bus.emit('notes', []); }
});
