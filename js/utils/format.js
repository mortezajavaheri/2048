export const fmtNum = (n) => new Intl.NumberFormat().format(Math.round(n || 0));

export function fmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function timeAgo(date) {
  if (!date) return 'never';
  const d = typeof date === 'string' || typeof date === 'number' ? new Date(date) : date;
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString();
}

export function clockTime(date) {
  return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Level/XP curve. Mirrors SQL _level_for_xp(). */
export const levelForXp = (xp) => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
export const xpForLevel = (lvl) => 100 * (lvl - 1) * (lvl - 1);
export function levelProgress(xp) {
  const lvl = levelForXp(xp);
  const lo = xpForLevel(lvl);
  const hi = xpForLevel(lvl + 1);
  return { level: lvl, into: xp - lo, need: hi - lo, pct: clamp(((xp - lo) / (hi - lo)) * 100, 0, 100) };
}

export const MODE_LABELS = {
  classic: 'Classic', time60: 'Time Attack 60s', time120: 'Time Attack 120s', big5: 'Big Board 5×5', big6: 'Big Board 6×6',
  daily: 'Daily Puzzle', challenge: 'Challenge', versus: 'Versus', all: 'All modes',
};

export const ACTIVITY_LABELS = {
  idle: 'Online', classic: 'Playing Classic', time_attack: 'Playing Time Attack', big_board: 'Playing Big Board',
  daily: 'Playing Daily Puzzle', challenge: 'Playing a Challenge', versus: 'Playing Versus', match: 'In a Match',
};
