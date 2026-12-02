// localStorage wrapper (never throws; falls back to memory) + settings store.
import { bus } from '../utils/bus.js';

const NS = 'arena2048:';
const mem = new Map();
const ls = () => { try { return window.localStorage; } catch { return null; } };

export const store = {
  get(key, fallback = null) {
    try {
      const raw = ls()?.getItem(NS + key);
      if (raw !== null && raw !== undefined) return JSON.parse(raw);
    } catch { /* corrupted value -> fallback */ }
    return mem.has(key) ? mem.get(key) : fallback;
  },
  set(key, value) {
    mem.set(key, value);
    try { ls()?.setItem(NS + key, JSON.stringify(value)); } catch { /* quota / private mode */ }
  },
  remove(key) {
    mem.delete(key);
    try { ls()?.removeItem(NS + key); } catch { /* ignore */ }
  },
  keys() {
    const out = [];
    try { const s = ls(); for (let i = 0; i < (s?.length ?? 0); i++) { const k = s.key(i); if (k?.startsWith(NS)) out.push(k.slice(NS.length)); } } catch { /* ignore */ }
    return out;
  },
};

const DEFAULTS = {
  theme: 'dark', // dark | light | auto
  skin: 'classic',
  motion: 'auto', // auto | reduce | full
  sfx: true,
  music: false,
  sfxVolume: 0.7,
  musicVolume: 0.35,
  haptics: true,
  submitOnline: true,
  visibility: 'friends', // private | friends | public
  nickname: 'Player',
  avatar: '🦊',
};

let current = { ...DEFAULTS, ...(store.get('settings', {}) || {}) };

export const settings = {
  get: () => current,
  set(patch) {
    current = { ...current, ...patch };
    store.set('settings', current);
    applySettings();
    bus.emit('settings', current);
  },
  reset() { current = { ...DEFAULTS }; store.set('settings', current); applySettings(); bus.emit('settings', current); },
};

export function applySettings() {
  const root = document.documentElement;
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = current.theme === 'auto' ? (dark ? 'dark' : 'light') : current.theme;
  root.dataset.skin = current.skin;
  const sysReduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  root.dataset.motion = current.motion === 'reduce' || (current.motion === 'auto' && sysReduce) ? 'reduce' : 'full';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = root.dataset.theme === 'dark' ? '#0d0b1e' : '#f4f1ff';
}
