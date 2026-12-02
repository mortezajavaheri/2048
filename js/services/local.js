// Personal Mode persistence: stats, history, achievements, XP, daily rewards. 100% offline.
import { store } from './storage.js';
import { getData } from './data.js';
import { bus } from '../utils/bus.js';
import { levelForXp } from '../utils/format.js';
import { dailyKey } from '../game/rng.js';

const DEFAULT_STATS = {
  gamesPlayed: 0, totalMerges: 0, totalMoves: 0, totalScore: 0, totalTimeMs: 0, bestScore: 0, bestTile: 0,
  wins2048: 0, dailyCompleted: 0, dailyStreak: 0, lastDailyReward: null, challengesCompleted: 0, xp: 0, perMode: {},
};

export const getStats = () => ({ ...DEFAULT_STATS, ...(store.get('stats', {}) || {}) });
const saveStats = (s) => { store.set('stats', s); bus.emit('stats', s); };

export const getHistory = () => store.get('history', []);
export const getUnlocked = () => store.get('achievements', {});
export const getChallengeProgress = () => store.get('challenges', {});
export const getDailyResults = () => store.get('daily', {});
export const getBest = (modeKey) => store.get('best:' + modeKey, 0);

function statValue(stats, stat) {
  switch (stat) {
    case 'dailyStreak': return stats.dailyStreak;
    default: return stats[stat] ?? 0;
  }
}

/** Unlock any newly satisfied local achievements. Returns the list of newly unlocked definitions. */
export function evaluateAchievements() {
  const data = getData();
  if (!data) return [];
  const stats = getStats();
  const unlocked = getUnlocked();
  const fresh = [];
  for (const a of data.achievements) {
    if (a.scope === 'online' || unlocked[a.id]) continue;
    if (statValue(stats, a.stat) >= a.gte) { unlocked[a.id] = Date.now(); fresh.push(a); stats.xp += a.xp; }
  }
  if (fresh.length) { store.set('achievements', unlocked); saveStats(stats); bus.emit('achievements', fresh); }
  return fresh;
}

/**
 * Record a finished game.
 * @param {{mode:string,size:number,score:number,maxTile:number,moves:number,merges:number,durationMs:number,won?:boolean,challengeId?:number,completed?:boolean}} g
 */
export function recordGame(g) {
  const stats = getStats();
  const before = levelForXp(stats.xp);
  const prevBest = getBest(g.mode);
  stats.gamesPlayed += 1;
  stats.totalMerges += g.merges || 0;
  stats.totalMoves += g.moves || 0;
  stats.totalScore += g.score || 0;
  stats.totalTimeMs += g.durationMs || 0;
  stats.bestScore = Math.max(stats.bestScore, g.score);
  stats.bestTile = Math.max(stats.bestTile, g.maxTile);
  if (g.maxTile >= 2048) stats.wins2048 += 1;
  const pm = stats.perMode[g.mode] || { games: 0, best: 0 };
  pm.games += 1; pm.best = Math.max(pm.best, g.score);
  stats.perMode[g.mode] = pm;

  const xpGained = 10 + Math.min(Math.floor(g.score / 100), 400) + (g.mode === 'daily' ? 20 : 0) + (g.completed ? 30 : 0);
  stats.xp += xpGained;

  if (g.mode === 'daily') {
    stats.dailyCompleted += 1;
    const d = getDailyResults();
    d[dailyKey()] = { score: g.score, maxTile: g.maxTile };
    store.set('daily', d);
  }
  if (g.challengeId && g.completed) {
    const c = getChallengeProgress();
    const prev = c[g.challengeId];
    if (!prev) stats.challengesCompleted += 1;
    c[g.challengeId] = { done: true, bestMoves: Math.min(prev?.bestMoves ?? Infinity, g.moves), score: Math.max(prev?.score ?? 0, g.score) };
    store.set('challenges', c);
  }

  const isBest = g.score > prevBest && g.score > 0;
  if (isBest) store.set('best:' + g.mode, g.score);

  const hist = getHistory();
  hist.unshift({ t: Date.now(), mode: g.mode, size: g.size, score: g.score, maxTile: g.maxTile, moves: g.moves, durMs: g.durationMs, completed: !!g.completed });
  store.set('history', hist.slice(0, 100));
  saveStats(stats);

  const newAch = evaluateAchievements();
  const after = levelForXp(getStats().xp);
  return { xpGained: xpGained + newAch.reduce((a, b) => a + b.xp, 0), newAch, leveledUp: after > before, level: after, isBest };
}

/** Daily login reward (cosmetic progression only: XP). */
export function dailyRewardStatus() {
  const s = getStats();
  const today = dailyKey();
  return { canClaim: s.lastDailyReward !== today, streak: s.dailyStreak, last: s.lastDailyReward };
}

export function claimDailyReward() {
  const s = getStats();
  const today = dailyKey();
  if (s.lastDailyReward === today) return null;
  const y = new Date(); y.setUTCDate(y.getUTCDate() - 1);
  s.dailyStreak = s.lastDailyReward === dailyKey(y) ? s.dailyStreak + 1 : 1;
  s.lastDailyReward = today;
  const xp = 20 + Math.min(s.dailyStreak, 7) * 5;
  s.xp += xp;
  saveStats(s);
  evaluateAchievements();
  return { xp, streak: s.dailyStreak };
}

export function resetAllLocal() {
  for (const k of store.keys()) if (k !== 'settings') store.remove(k);
  bus.emit('stats', getStats());
}

export function exportAll() {
  const out = {};
  for (const k of store.keys()) out[k] = store.get(k);
  return out;
}

export function importAll(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('Invalid backup file');
  const allowed = /^(stats|history|achievements|challenges|daily|settings|best:[a-z0-9]+|game:[a-z0-9:_-]+)$/i;
  for (const [k, v] of Object.entries(obj)) if (allowed.test(k)) store.set(k, v);
  bus.emit('stats', getStats());
}
