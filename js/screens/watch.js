// Spectator mode: watch a friend's solo game (#/watch/session/:id) or a live match (#/watch/match/:id).
import { html, h, setHTML, $, onAction } from '../utils/dom.js';
import { StaticBoard } from '../game/board.js';
import { getSession, subscribeSession } from '../services/scores.js';
import { getMatch, subscribeMatch, listMessages, sendMessage, EMOJIS } from '../services/matches.js';
import { getProfile } from '../services/social.js';
import { auth } from '../services/auth.js';
import { fmtNum, fmtTime, MODE_LABELS } from '../utils/format.js';
import { friendlyError } from '../services/supabase.js';
import { floatEmoji } from '../utils/fx.js';
import { sound } from '../services/sound.js';
import { toast } from '../components/ui.js';
import { openAuthModal } from '../components/auth-modal.js';
import { isOnlineConfigured } from '../config.js';

export default {
  async mount(root, route) {
    if (!isOnlineConfigured() || !auth.user) {
      setHTML(root, html`<div class="empty"><div class="big">👁</div><h2>Sign in to spectate</h2><button class="btn btn-primary" data-action="login">Sign in</button></div>`);
      onAction(root, { login: () => openAuthModal('login') });
      return;
    }
    const [kind, id] = route.params;
    if (kind === 'session') return watchSession(root, id);
    if (kind === 'match') return watchMatch(root, id);
    setHTML(root, html`<div class="empty"><p>Nothing to watch.</p><a class="btn" href="#/friends">Back to friends</a></div>`);
    return undefined;
  },
};

async function watchSession(root, id) {
  let sess;
  try { sess = await getSession(id); } catch (e) { sess = null; }
  if (!sess) {
    setHTML(root, html`<div class="empty"><div class="big">🔒</div><h2>Game not available</h2><p>It may have ended, or it is private.</p><a class="btn btn-primary" href="#/friends">Back to friends</a></div>`);
    return undefined;
  }
  const owner = await getProfile(sess.user_id).catch(() => null);
  setHTML(root, html`<div class="game-wrap">
    <div class="row between"><div class="row"><span class="avatar">${owner?.avatar || '🙂'}</span><div><b>${owner?.display_name || 'Player'}</b><div class="muted" style="font-size:.8rem">@${owner?.username || ''} · ${MODE_LABELS[sess.mode] || sess.mode}</div></div></div>
      <span class="chip on" id="live">👁 LIVE</span></div>
    <div class="hud"><div class="hud-box"><small>Score</small><b id="w-score">0</b></div><div class="hud-box"><small>Highest tile</small><b id="w-max">0</b></div>
      <div class="hud-box"><small>Moves</small><b id="w-moves">0</b></div><div class="hud-box"><small>Duration</small><b id="w-time">0:00</b></div></div>
    <div id="wb"></div><p class="hint">You are watching. Spectators cannot control the game.</p>
    <a class="btn" href="#/friends">⬅ Back to friends</a></div>`);
  const board = new StaticBoard($('#wb', root), sess.size);
  const started = new Date(sess.started_at).getTime();
  let ended = sess.status !== 'active';
  let endedAt = sess.ended_at ? new Date(sess.ended_at).getTime() : null;
  const apply = (s) => {
    $('#w-score', root).textContent = fmtNum(s.score);
    $('#w-max', root).textContent = s.max_tile;
    $('#w-moves', root).textContent = s.moves;
    if (s.board) board.update(s.board);
    if (s.status !== 'active') { ended = true; endedAt = s.ended_at ? new Date(s.ended_at).getTime() : Date.now(); const l = $('#live', root); if (l) { l.textContent = 'Game ended'; l.className = 'chip'; } }
  };
  apply(sess);
  const clock = setInterval(() => { const t = $('#w-time', root); if (t) t.textContent = fmtTime((ended ? endedAt : Date.now()) - started); }, 500);
  const unsub = await subscribeSession(id, apply);
  // Safety net if a realtime event is missed.
  const poll = setInterval(async () => { try { const s = await getSession(id); if (s) apply(s); else ended = true; } catch { /* ignore */ } }, 4000);
  return () => { clearInterval(clock); clearInterval(poll); unsub(); };
}

async function watchMatch(root, id) {
  let m;
  try { m = await getMatch(id); } catch (e) {
    setHTML(root, html`<div class="empty"><div class="big">🔒</div><h2>Match not available</h2><p>${friendlyError(e)}</p><a class="btn btn-primary" href="#/friends">Back</a></div>`);
    return undefined;
  }
  setHTML(root, html`<div class="section-title">👁 Spectating <span class="chip on" id="live">LIVE</span></div>
    <div class="versus-grid"><div class="stack">
      <div class="vs-bar" id="vs-bar"></div>
      <div class="grid cols-2"><div id="b0"></div><div id="b1"></div></div></div>
      <div class="chat"><div class="chat-log" id="log"></div><div class="float-layer" id="float"></div>
        <div class="chat-emoji">${EMOJIS.map((e) => html`<button class="chip-btn emoji-btn" data-action="emoji" data-e="${e}">${e}</button>`)}</div><div style="height:8px"></div></div></div>
    <p class="hint">Spectators can watch and react with emojis, but cannot play.</p>`);
  const boards = [new StaticBoard($('#b0', root), m.size), new StaticBoard($('#b1', root), m.size)];
  let cur = m;
  let offset = Date.parse(m.server_now) - Date.now();
  const names = new Map();
  const paint = (mm) => {
    cur = mm;
    mm.players.forEach((p, i) => { names.set(p.user_id, p.display_name); if (boards[i] && p.board) boards[i].update(p.board); });
    const left = mm.ends_at ? Math.max(0, Date.parse(mm.ends_at) - (Date.now() + offset)) : mm.duration_sec * 1000;
    setHTML($('#vs-bar', root), html`<div class="vs-player"><span class="avatar sm">${mm.players[0]?.avatar}</span><span class="nm">${mm.players[0]?.display_name}</span><span class="sc">${fmtNum(mm.players[0]?.score)}</span></div>
      <div class="vs-timer">${mm.status === 'finished' ? 'Final' : mm.status === 'playing' ? fmtTime(left) : mm.status}</div>
      <div class="vs-player right"><span class="avatar sm">${mm.players[1]?.avatar || '❔'}</span><span class="nm">${mm.players[1]?.display_name || 'Waiting…'}</span><span class="sc">${fmtNum(mm.players[1]?.score)}</span></div>`);
    if (mm.status === 'finished') { const l = $('#live', root); if (l) { l.textContent = 'Finished'; l.className = 'chip'; } }
  };
  paint(m);
  const log = $('#log', root);
  const addMsg = (x) => {
    if (log.querySelector(`[data-id="${x.id}"]`)) return;
    const mine = x.user_id === auth.user.id;
    log.appendChild(h('div', { class: 'chat-msg' + (mine ? ' mine' : ''), 'data-id': x.id },
      h('small', {}, names.get(x.user_id) || 'Spectator'), x.kind === 'emoji' ? h('span', { class: 'em' }, x.body) : x.body));
    log.scrollTop = log.scrollHeight;
  };
  (await listMessages(id).catch(() => [])).forEach(addMsg);
  const refetch = async () => { try { const x = await getMatch(id); offset = Date.parse(x.server_now) - Date.now(); paint(x); } catch { /* may have ended */ } };
  const unsub = await subscribeMatch(id, {
    onState: refetch,
    onMessage: (x) => { addMsg(x); if (x.kind === 'emoji' && x.user_id !== auth.user.id) { floatEmoji($('#float', root), x.body); sound.emoji(); } },
  });
  const poll = setInterval(refetch, 3000);
  const tick = setInterval(() => paint(cur), 1000);
  onAction(root, { emoji: async (el) => { try { await sendMessage(id, 'emoji', el.dataset.e); floatEmoji($('#float', root), el.dataset.e); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } } });
  return () => { clearInterval(poll); clearInterval(tick); unsub(); };
}
