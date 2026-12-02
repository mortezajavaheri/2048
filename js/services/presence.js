// Presence: heartbeat (online / activity / watchable session) + realtime friend activity.
import { getClient, rpc } from './supabase.js';
import { auth } from './auth.js';
import { CONFIG } from '../config.js';
import { bus } from '../utils/bus.js';

let timer = null;
let current = { activity: 'idle', session: null, match: null };
let channel = null;

async function beat() {
  if (!auth.user || document.hidden && current.activity === 'idle') return;
  try { await rpc('heartbeat', { p_activity: current.activity, p_session: current.session, p_match: current.match }); } catch { /* offline */ }
}

export const presence = {
  start() {
    if (timer || !auth.user) return;
    beat();
    timer = setInterval(beat, CONFIG.HEARTBEAT_MS);
    document.addEventListener('visibilitychange', this._vis);
    window.addEventListener('pagehide', this._hide);
    this.watchFriends();
  },
  stop() {
    clearInterval(timer); timer = null;
    document.removeEventListener('visibilitychange', this._vis);
    window.removeEventListener('pagehide', this._hide);
    if (channel) { channel.unsubscribe(); channel = null; }
  },
  _vis() { if (!document.hidden) beat(); },
  _hide() { if (auth.user) rpc('go_offline').catch(() => {}); },
  set(activity = 'idle', { session = null, match = null } = {}) {
    current = { activity, session, match };
    beat();
  },
  async watchFriends() {
    if (channel) return;
    const c = await getClient();
    if (!c || !auth.user) return;
    channel = c.channel('friend-activity')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'player_presence' }, (p) => bus.emit('presence', p))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => bus.emit('friends-changed'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friend_requests' }, () => bus.emit('friends-changed'))
      .subscribe();
  },
};

bus.on('auth', () => { if (auth.user) presence.start(); else presence.stop(); });
