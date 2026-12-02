// Play: mode picker, challenge list, and the game screen (solo modes).
import { html, h, onAction, $, setHTML } from '../utils/dom.js';
import { getData, modeById } from '../services/data.js';
import { GameController } from '../game/controller.js';
import { randomSeed, dailySeed, dailyKey } from '../game/rng.js';
import { store, settings } from '../services/storage.js';
import { recordGame, getBest, getChallengeProgress, getDailyResults } from '../services/local.js';
import { sound } from '../services/sound.js';
import { confetti, countUp, shake } from '../utils/fx.js';
import { fmtNum, fmtTime, MODE_LABELS } from '../utils/format.js';
import { openModal, toast, confirmDialog } from '../components/ui.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { startSession, submitScore, makeStatePusher, setVisibility, abandonSession } from '../services/scores.js';
import { presence } from '../services/presence.js';
import { friendlyError } from '../services/supabase.js';
import { go } from '../router.js';

const ACTIVITY = { classic: 'classic', time60: 'time_attack', time120: 'time_attack', big5: 'big_board', big6: 'big_board', daily: 'daily', challenge: 'challenge' };

function modePicker(root) {
  const d = getData();
  setHTML(root, html`<div class="section-title">🎮 Choose your game</div>
    <div class="grid auto">${d.modes.map((m) => html`
      <a class="mode-card" style="--mc:${m.color}" href="#/${m.id === 'versus' ? 'arena' : 'play/' + m.id}">
        <span class="ico">${m.icon}</span><b>${m.name}</b><span>${m.desc}</span></a>`)}</div>`);
  return () => {};
}

function challengeList(root) {
  const { challenges } = getData();
  const prog = getChallengeProgress();
  const done = Object.keys(prog).length;
  setHTML(root, html`<div class="section-title">🧩 Challenges <span class="chip">${done}/${challenges.length} complete</span></div>
    <div class="grid auto">${challenges.map((c) => html`
      <a class="mode-card" style="--mc:${['#34d399', '#22d3ee', '#fbbf24', '#fb923c', '#fb7185'][c.difficulty - 1]}" href="#/play/challenge/${c.id}">
        <span class="row between"><b>#${c.id} ${c.name}</b>${prog[c.id] ? html`<span class="chip ok">✓ ${prog[c.id].bestMoves} moves</span>` : ''}</span>
        <span>${c.desc}</span>
        <span>${'★'.repeat(c.difficulty)}${'☆'.repeat(5 - c.difficulty)} · ${c.size}×${c.size}${c.obstacles ? ' · obstacles' : ''}</span></a>`)}</div>`);
  return () => {};
}

async function gameScreen(root, modeId, challengeId) {
  const data = getData();
  const mode = modeById(modeId);
  const challenge = challengeId ? data.challenges.find((c) => c.id === Number(challengeId)) : null;
  if (!mode || (modeId === 'challenge' && !challenge)) { go('play'); return () => {}; }

  const key = `game:${modeId}${challenge ? ':' + challenge.id : ''}${modeId === 'daily' ? ':' + dailyKey() : ''}`;
  const timed = !!mode.limit;
  const persistable = !timed;
  const onlineMode = mode.online;
  const wantsRanked = () => !!(onlineMode && auth.user && settings.get().submitOnline && navigator.onLine && isOnlineConfigured());

  let ctl = null; let session = null; let pusher = null; let disposed = false; let timeUnit = null;
  let dailyPractice = false;
  const rulesBase = () => ({
    timeLimit: challenge?.timeLimit || mode.limit || 0,
    maxMoves: challenge?.maxMoves || 0,
    goal: challenge?.goal || null,
    allowUndo: false,
    noPause: timed || !!challenge?.timeLimit,
  });

  if (modeId === 'daily' && getDailyResults()[dailyKey()]) {
    const r = getDailyResults()[dailyKey()];
    const choice = await new Promise((res) => {
      setHTML(root, html`<div class="card center stack" style="max-width:480px;margin:auto"><div style="font-size:3rem">📅</div>
        <h2>You already played today</h2><p class="muted">Today’s score: <b>${fmtNum(r.score)}</b> (best tile ${r.maxTile}). A new puzzle arrives at 00:00 UTC.</p>
        <button class="btn btn-primary" data-action="practice">Practice today’s board (not scored)</button><a class="btn" href="#/play">Back</a></div>`);
      onAction(root, { practice: () => res('practice') });
    });
    if (disposed) return () => {};
    dailyPractice = choice === 'practice';
  }

  setHTML(root, html`<div class="game-wrap">
    <div class="row between"><div class="section-title" style="margin:0">${mode.icon} ${challenge ? `#${challenge.id} ${challenge.name}` : mode.name}
      <span class="chip" id="ranked-chip"></span></div><a class="btn btn-sm" href="#/play${modeId === 'challenge' ? '/challenge' : ''}">⬅ Modes</a></div>
    ${challenge ? html`<div class="goal-banner">🎯 ${challenge.desc}</div>` : ''}
    <div class="hud">
      <div class="hud-box"><small>Score</small><b id="h-score">0</b></div>
      <div class="hud-box"><small>Best</small><b id="h-best">0</b></div>
      <div class="hud-box"><small id="h-m-l">Moves</small><b id="h-moves">0</b></div>
      <div class="hud-box timer"><small>${mode.limit || challenge?.timeLimit ? 'Time left' : 'Time'}</small><b id="h-time">0:00</b></div>
    </div>
    <div class="board-stage" id="stage"><div id="board"></div><div id="overlay-slot"></div></div>
    <div class="game-actions">
      <button class="btn" data-action="restart">🔄 Restart</button>
      <button class="btn" data-action="pause" id="b-pause">⏸ Pause</button>
      ${!timed && !challenge ? html`<button class="btn btn-gold" data-action="finish">🏁 Finish</button>` : ''}
    </div>
    <div class="row" style="justify-content:center" id="vis-row"></div>
    <p class="hint">Arrow keys / <span class="kbd">W</span><span class="kbd">A</span><span class="kbd">S</span><span class="kbd">D</span> or swipe</p>
  </div>`);

  const $h = (id) => $('#' + id, root);
  const best = () => (challenge ? 0 : getBest(modeId));

  async function newConfig() {
    let seed = randomSeed();
    if (modeId === 'daily') seed = dailySeed();
    session = null;
    if (wantsRanked() && !dailyPractice) {
      try {
        session = await startSession(onlineMode, settings.get().visibility);
        seed = Number(session.seed);
        pusher = makeStatePusher(session.id);
      } catch (e) {
        if (String(e.message).includes('daily_already_played')) dailyPractice = true;
        toast(friendlyError(e) + ' Playing unranked.', { icon: 'ℹ️' });
      }
    }
    if (challenge) {
      return { size: challenge.size, seed: challenge.seed, obstacles: challenge.obstacles || [], preset: challenge.preset || [],
        target: challenge.goal.type === 'tile' ? challenge.goal.value : 2048 };
    }
    return { size: mode.size, seed, target: 2048 };
  }

  function updateChip() {
    const c = $h('ranked-chip');
    if (!c) return;
    c.textContent = session ? '🏆 Ranked' : dailyPractice ? 'Practice' : 'Personal';
    c.className = 'chip' + (session ? ' on' : '');
    const row = $h('vis-row');
    if (session) {
      setHTML(row, html`<label class="muted" for="vis" style="font-size:.8rem">Who can watch:</label>
        <select class="input" id="vis" style="width:auto"><option value="private">Only me</option><option value="friends">Friends</option><option value="public">Everyone</option></select>`);
      const sel = $('#vis', row); sel.value = settings.get().visibility;
      sel.addEventListener('change', () => { settings.set({ visibility: sel.value }); setVisibility(session.id, sel.value).catch(() => {}); });
    } else row.replaceChildren();
  }

  function hud() {
    const g = ctl.game;
    countUp($h('h-score'), g.score, 350);
    $h('h-best').textContent = fmtNum(Math.max(best(), g.score));
    if (ctl.movesLeft !== null) { $h('h-m-l').textContent = 'Moves left'; $h('h-moves').textContent = ctl.movesLeft; } else $h('h-moves').textContent = g.moves.length;
    $h('b-pause').classList.toggle('hidden', ctl.rules.noPause);
  }
  function clock({ elapsed, remaining }) {
    const el = $h('h-time');
    if (!el) return;
    const ms = remaining !== null ? remaining : elapsed;
    el.textContent = fmtTime(remaining !== null ? Math.ceil(ms / 1000) * 1000 : ms);
    el.classList.toggle('low', remaining !== null && remaining < 10000);
  }

  function setOverlay(node) { const s = $h('overlay-slot'); s.replaceChildren(); if (node) s.appendChild(node); }

  async function countdown() {
    for (const n of [3, 2, 1]) {
      setOverlay(h('div', { class: 'overlay' }, h('div', { class: 'count' }, String(n))));
      sound.tick(); await new Promise((r) => setTimeout(r, 800));
      if (disposed) return;
    }
    setOverlay(null); sound.go();
  }

  function wire() {
    ctl.on('move', ({ res, game }) => {
      hud();
      if (res.gained) {
        const p = h('span', { class: 'score-pop' }, '+' + res.gained);
        $h('stage').appendChild(p); setTimeout(() => p.remove(), 800);
        sound.merge(Math.max(...res.merged.map((m) => m.v)));
        sound.haptic(res.merged.length > 1 ? 25 : 12);
      } else sound.move();
      if (persistable) store.set(key, { ...ctl.serialize(), ranked: session?.id || null });
      pusher?.(game);
    });
    ctl.on('invalid', () => { shake($h('board')); });
    ctl.on('tick', clock);
    ctl.on('win', () => {
      sound.win(); confetti(160);
      toast(h('div', {}, h('b', {}, challenge ? 'Goal reached!' : `You reached ${ctl.game.target}!`), h('br'), 'Keep going for a higher score.'), { icon: '🏆', type: 'ok' });
    });
    ctl.on('pause', () => {
      const ov = h('div', { class: 'overlay' }, h('h2', {}, '⏸ Paused'), h('button', { class: 'btn btn-primary btn-lg', onclick: () => ctl.resume() }, 'Resume'));
      setOverlay(ov);
    });
    ctl.on('resume', () => setOverlay(null));
    ctl.on('end', onEnd);
  }

  async function start(resumeData = null) {
    updateChip();
    let cfg;
    if (resumeData) {
      cfg = resumeData.config;
      if (resumeData.ranked && wantsRanked()) { session = { id: resumeData.ranked }; pusher = makeStatePusher(session.id); }
    } else cfg = await newConfig();
    if (disposed) return;
    ctl?.destroy();
    ctl = new GameController({ boardEl: $h('board'), inputEl: $h('stage'), config: cfg, rules: rulesBase(),
      moves: resumeData?.moves || '', elapsedMs: resumeData?.elapsedMs || 0 });
    wire(); updateChip(); hud(); clock({ elapsed: ctl.elapsed, remaining: ctl.remainingMs });
    presence.set(session ? ACTIVITY[modeId] : 'idle', { session: session?.id });
    if (session) pusher?.(ctl.game);
    if (ctl.rules.timeLimit) { await countdown(); if (disposed) return; ctl.startClock(); }
  }

  async function onEnd(r) {
    if (disposed) return;
    store.remove(key);
    sound.haptic(40);
    const completed = r.reason === 'goal';
    const failed = !!challenge && !completed;
    let server = null; let serverErr = null;
    if (session) {
      try { server = await submitScore(session.id, r.log, r.durationMs); } catch (e) { serverErr = friendlyError(e); }
      session = null; pusher = null;
    }
    const prevBest = best();
    const rec = recordGame({ mode: modeId, size: r.size, score: r.score, maxTile: r.maxTile, moves: r.moves, merges: r.merges, durationMs: r.durationMs, won: r.won, challengeId: challenge?.id, completed });
    if (failed) sound.lose(); else if (completed || r.won || rec.isBest) { sound.win(); confetti(200); } else sound.lose();
    if (failed) shake($h('board'));
    const title = completed ? '🎉 Challenge complete!' : failed ? '💥 Challenge failed' : r.reason === 'time-up' ? '⏱ Time’s up!' : r.reason === 'game-over' ? 'Game over' : 'Game finished';
    const reasonText = { 'out-of-moves': 'You ran out of moves.', 'game-over': 'No moves left.' }[r.reason] || '';
    const m = openModal(html`<div class="result-box"><h2 class="grad-text">${title}</h2><p class="muted">${reasonText}</p>
      <div class="big">${fmtNum(r.score)}</div>${rec.isBest && prevBest ? html`<div class="chip on">🆕 New best!</div>` : ''}
      <div class="grid cols-3" style="margin:12px 0"><div class="stat"><b>${r.maxTile}</b><small>Best tile</small></div><div class="stat"><b>${r.moves}</b><small>Moves</small></div><div class="stat"><b>+${rec.xpGained}</b><small>XP</small></div></div>
      ${rec.leveledUp ? html`<p>⬆️ <b>Level ${rec.level}!</b></p>` : ''}
      ${server ? html`<p class="chip ok">✔ Verified & submitted to the leaderboard</p>${server.new_achievements?.length ? html`<p>🏅 Online achievements: ${server.new_achievements.length}</p>` : ''}` : ''}
      ${serverErr ? html`<p class="chip warn">⚠ ${serverErr}</p>` : ''}
      <div class="row" style="justify-content:center;margin-top:10px">
        ${challenge && completed && challenge.id < 20 ? html`<a class="btn btn-gold" href="#/play/challenge/${challenge.id + 1}" data-action="close">Next challenge ➜</a>` : ''}
        <button class="btn btn-primary" data-action="again">Play again</button>
        ${modeId === 'daily' || !onlineMode ? '' : html`<a class="btn" href="#/leaderboard">🏆 Ranks</a>`}
        <a class="btn" href="#/play">Modes</a></div></div>`, { onClose: () => {} });
    onAction(m.el, { again: () => { m.close(); if (modeId === 'daily') { dailyPractice = true; } start(); }, close: () => m.close() });
    m.el.addEventListener('click', (e) => { if (e.target.closest('a')) m.close(); });
    presence.set('idle');
  }

  onAction(root, {
    pause: () => ctl?.pause(),
    restart: async () => {
      const g = ctl.game;
      if (!ctl.ended && g.moves.length > 15 && !(await confirmDialog('Restart?', 'Your current game will be lost.', 'Restart', true))) return;
      if (session) { abandonSession(session.id).catch(() => {}); session = null; }
      store.remove(key); start();
    },
    finish: async () => {
      if (ctl.game.moves.length === 0) return;
      if (await confirmDialog('Finish this game?', 'Your score will be recorded.', 'Finish')) ctl.finish();
    },
  });

  const saved = persistable ? store.get(key) : null;
  if (saved?.moves && saved.config) {
    try { await start(saved); toast('Resumed your saved game.', { icon: '▶️' }); } catch { store.remove(key); await start(); }
  } else await start();

  return () => {
    disposed = true;
    ctl?.destroy();
    pusher?.flush?.();
    if (session && ctl && !ctl.ended) abandonSession(session.id).catch(() => {});
    presence.set('idle');
    void timeUnit;
  };
}

export default {
  async mount(root, route) {
    const [modeId, challengeId] = route.params;
    if (!modeId) return modePicker(root);
    if (modeId === 'challenge' && !challengeId) return challengeList(root);
    if (!modeById(modeId) || modeId === 'versus') { go('play'); return () => {}; }
    return gameScreen(root, modeId, challengeId);
  },
};
export { MODE_LABELS };
