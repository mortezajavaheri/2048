// Supabase Authentication + profile.
import { getClient, friendlyError, rpc, query } from './supabase.js';
import { isOnlineConfigured } from '../config.js';
import { bus } from '../utils/bus.js';

export const auth = { user: null, profile: null, ready: false };

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
// Players sign in with username + password only. Supabase needs an email-shaped identifier, so we derive a
// private, non-deliverable one from the (case-insensitive) username. No email is ever sent or collected.
const ALIAS_DOMAIN = 'players.arena2048.app';
const aliasEmail = (username) => `${String(username).trim().toLowerCase()}@${ALIAS_DOMAIN}`;

export const isSignedIn = () => !!auth.user;

async function loadProfile() {
  if (!auth.user) { auth.profile = null; return; }
  try {
    const rows = await query((c) => c.from('profiles').select('*').eq('id', auth.user.id).limit(1));
    auth.profile = rows?.[0] || null;
  } catch (e) { console.warn('[auth] profile', e.message); }
}

export async function refreshProfile() { await loadProfile(); bus.emit('auth', auth); return auth.profile; }

export async function initAuth() {
  if (!isOnlineConfigured()) { auth.ready = true; return; }
  const c = await getClient();
  if (!c) { auth.ready = true; return; }
  const { data } = await c.auth.getSession();
  auth.user = data?.session?.user || null;
  await loadProfile();
  auth.ready = true;
  c.auth.onAuthStateChange(async (event, session) => {
    const prev = auth.user?.id;
    auth.user = session?.user || null;
    if (auth.user?.id !== prev || event === 'USER_UPDATED') await loadProfile();
    bus.emit('auth', auth);
  });
  bus.emit('auth', auth);
}

export function validateSignup({ password, username, displayName }) {
  if (!USERNAME_RE.test(username || '')) return 'Username must be 3–20 letters, digits or underscores.';
  if ((displayName || '').trim().length > 30) return 'Display name is limited to 30 characters.';
  if ((password || '').length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Password needs at least one letter and one digit.';
  return null;
}

export async function usernameAvailable(username) {
  if (!USERNAME_RE.test(username)) return false;
  try { return await rpc('username_available', { p_username: username }); } catch { return true; }
}

export async function signUp({ password, username, displayName }) {
  const bad = validateSignup({ password, username, displayName });
  if (bad) throw new Error(bad);
  const c = await getClient();
  if (!c) throw new Error('Online features are not available right now.');
  if (!(await usernameAvailable(username))) throw new Error('That username is already taken.');
  const { data, error } = await c.auth.signUp({
    email: aliasEmail(username), password,
    options: { data: { username, display_name: (displayName || username).trim() } },
  });
  if (error) throw new Error(friendlyError(error));
  if (!data.session) await signIn(username, password); // in case the project still requires confirmation
}

export async function signIn(username, password) {
  if (!USERNAME_RE.test(username || '')) throw new Error('Enter your username (letters, digits, underscore).');
  if (!password) throw new Error('Enter your password.');
  const c = await getClient();
  if (!c) throw new Error('Online features are not available right now.');
  const { error } = await c.auth.signInWithPassword({ email: aliasEmail(username), password });
  if (error) throw new Error(/Invalid login/i.test(error.message) ? 'Wrong username or password.' : friendlyError(error));
}

export async function signOut() {
  const c = await getClient();
  try { await rpc('go_offline'); } catch { /* ignore */ }
  await c?.auth.signOut();
}

export async function setNewPassword(password) {
  if ((password || '').length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('Password needs 8+ characters with a letter and a digit.');
  }
  const c = await getClient();
  const { error } = await c.auth.updateUser({ password });
  if (error) throw new Error(friendlyError(error));
}

export async function updateProfile(patch) {
  const clean = {};
  if (patch.username !== undefined) {
    if (!USERNAME_RE.test(patch.username)) throw new Error('Username must be 3–20 letters, digits or underscores.');
    clean.username = patch.username;
  }
  if (patch.display_name !== undefined) {
    const d = patch.display_name.trim();
    if (!d || d.length > 30) throw new Error('Display name must be 1–30 characters.');
    clean.display_name = d;
  }
  if (patch.avatar !== undefined) clean.avatar = String(patch.avatar).slice(0, 16);
  if (patch.bio !== undefined) {
    if (patch.bio.length > 160) throw new Error('Bio is limited to 160 characters.');
    clean.bio = patch.bio;
  }
  const c = await getClient();
  const { error } = await c.from('profiles').update(clean).eq('id', auth.user.id);
  if (error) throw new Error(friendlyError(error));
  await refreshProfile();
}
