// Supabase client (browser CDN build, loaded lazily so Personal Mode never depends on it).
import { CONFIG, isOnlineConfigured } from '../config.js';

let client = null;
let loading = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.supabase?.createClient) return resolve();
    const s = document.createElement('script');
    s.src = src; s.async = true; s.crossOrigin = 'anonymous';
    s.onload = resolve; s.onerror = () => reject(new Error('Could not load the Supabase library'));
    document.head.appendChild(s);
  });
}

/** Resolves to the client, or null when online features are unavailable. Never throws. */
export async function getClient() {
  if (client) return client;
  if (!isOnlineConfigured() || !navigator.onLine) return null;
  if (!loading) {
    loading = loadScript(CONFIG.SUPABASE_JS_CDN)
      .then(() => {
        client = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
          realtime: { params: { eventsPerSecond: 20 } },
        });
        return client;
      })
      .catch((e) => { console.warn('[supabase]', e.message); loading = null; return null; });
  }
  return loading;
}

export const clientIfReady = () => client;

const ERRORS = {
  not_authenticated: 'Please sign in first.',
  invalid_target: 'That action is not allowed.',
  user_not_found: 'Player not found.',
  blocked: 'You cannot interact with this player.',
  already_friends: 'You are already friends.',
  already_requested: 'Friend request already sent.',
  too_many_requests: 'Too many pending requests. Try again later.',
  request_not_found: 'That request no longer exists.',
  not_friends: 'You can only invite friends.',
  already_in_match: 'You are already in a match. Resume or leave it first.',
  room_unavailable: 'That room is not available.',
  invalid_code: 'Room codes have 6 letters or digits.',
  match_not_found: 'Match not found or you are not allowed to see it.',
  invalid_state: 'That is not possible right now.',
  rate_limited: 'Slow down a little!',
  invalid_message: 'That message is not allowed.',
  daily_already_played: 'You already played today’s daily puzzle.',
  already_claimed: 'Reward already claimed today.',
  time_exceeded: 'The time limit had already passed — score not accepted.',
  too_fast: 'That game looked too fast to be human — score not accepted.',
  invalid_replay: 'The server could not verify that game — score not accepted.',
  session_not_found: 'Game session not found.',
  session_closed: 'This game was already submitted.',
  cannot_join_own_room: 'You cannot join your own room.',
  reason_required: 'Please give a reason.',
};

export function friendlyError(e) {
  const msg = String(e?.message || e || '');
  for (const k of Object.keys(ERRORS)) if (msg.includes(k)) return ERRORS[k];
  if (/duplicate key.*username|profiles_username/i.test(msg)) return 'That username is already taken.';
  if (/Invalid login credentials/i.test(msg)) return 'Wrong email or password.';
  if (/Email not confirmed/i.test(msg)) return 'Please confirm your email first (check your inbox).';
  if (/User already registered/i.test(msg)) return 'An account with this email already exists.';
  if (/Password should be/i.test(msg)) return 'Password is too weak (use at least 8 characters).';
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Please wait a minute.';
  if (/Failed to fetch|NetworkError|offline/i.test(msg)) return 'Network problem — you appear to be offline.';
  return 'Something went wrong. Please try again.';
}

export async function rpc(name, args = {}) {
  const c = await getClient();
  if (!c) throw new Error('offline');
  const { data, error } = await c.rpc(name, args);
  if (error) { const err = new Error(error.message); err.code = error.code; throw err; }
  return data;
}

export async function query(fn) {
  const c = await getClient();
  if (!c) throw new Error('offline');
  const { data, error } = await fn(c);
  if (error) throw new Error(error.message);
  return data;
}
