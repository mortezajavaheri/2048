// Live versus match: waiting room -> lobby/ready -> countdown -> play -> results (+ rematch), with chat & reactions.
import { html, h, setHTML, $, onAction } from '../utils/dom.js';
import { GameController } from '../game/controller.js';
import { StaticBoard } from '../game/board.js';
import { auth } from '../services/auth.js';
import { getMatch, subscribeMatch, quickMatch, setReady, leaveMatch, advanceMatch, reportState, finishMyGame, requestRematch, listMessages, sendMessage, EMOJIS, QUICK_MESSAGES } from '../services/matches.js';
import { blockUser, reportUser } from '../services/social.js';
import { presence } from '../services/presence.js';
import { friendlyError } from '../services/supabase.js';
import { sound } from '../services/sound.js';
import { confetti, floatEmoji, shake } from '../utils/fx.js';
import { fmtNum, fmtTime, clockTime } from '../utils/format.js';
import { throttleTrailing, debounce } from '../utils/dom.js';
import { CONFIG } from '../config.js';
import { toast, confirmDialog } from '../components/ui.js';
import { go } from '../router.js';

export async function mountMatch(root, id) {
  let m = null; let offset = 0; let phase = null; let ctl = null; let myDone = false; let disposed = false;
  let opp = null; let clockTimer = null; let advTimer = null; let pusher = null; let autoReady = false;
  const names = new Map();
  const me = auth.user.id;
  const serverNow = () => Date.now() + offset;

  setHTML(root, html`<div class="versus-grid">
    <div class="stack"><div class="vs-bar" id="vs-bar"></div><div id="stage-area"></div></div>
    <div class="chat" id="chat-box"><div class="chat-log" id="log" aria-live="polite"></div><div class="float-layer" id="float"></div>
      <div class="chat-emoji">${EMOJIS.map((e) => html`<button class="chip-btn emoji-btn" data-action="emoji" data-e="${e}" aria-label="Send ${e}">${e}</button>`)}</div>
      <div class="chat-quick">${QUICK_MESSAGES.map((q) => html`<button class="chip-btn" data-action="quick" data-q="${q}">${q}</button>`)}</div>
      <form class="chat-form" id="chat-form"><input class="input" id="chat-in" maxlength="200" placeholder="Say something…" autocomplete="off"><button class="btn btn-primary btn-sm" type="submit">Send</button></form></div></div>`);
  const stage = $('#stage-area', root); const log = $('#log', root);

  /* ---------- chat ---------- */
  const addMsg = (x) => {
    if (log.querySelector(`[data-id="${x.id}"]`)) return;
    const mine = x.user_id === me;
    log.appendChild(h('div', { class: 'chat-msg' + (mine ? ' mine' : ''), 'data-id': x.id },
      h('small', {}, (mine ? 'You' : names.get(x.user_id) || 'Spectator') + ' · ' + clockTime(x.created_at)),
      x.kind === 'emoji' ? h('span', { class: 'em' }, x.body) : x.body));
    log.scrollTop = log.scrollHeight;
  };
  const say = async (kind, body) => {
    try {
      await sendMessage(id, kind, body);
      if (kind === 'emoji') { floatEmoji($('#float', root), body); sound.emoji(); }
    } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '💬', ms: 2500 }); }
  };

  /* ---------- state ---------- */
  const players = () => m.players || [];
  const myP = () => players().find((p) => p.user_id === me);
  const oppP = () => players().find((p) => p.user_id !== me);

  async function fetchMatch() {
    const x = await getMatch(id);
    offset = Date.parse(x.server_now) - Date.now();
    m = x;
    x.players.forEach((p) => names.set(p.user_id, p.display_name));
    return x;
  }

  function bar() {
    const a = myP(); const b = oppP();
    const left = m.status === 'playing' ? Math.max(0, Date.parse(m.ends_at) - serverNow()) : m.status === 'finished' ? 0 : m.duration_sec * 1000;
    const myScore = ctl && !myDone ? ctl.game.score : a?.score;
    setHTML($('#vs-bar', root), html`
      <div class="vs-player ${(myScore ?? 0) > (b?.score ?? 0) ? 'lead' : ''}"><span class="avatar sm">${a?.avatar || '🙂'}</span><div class="grow" style="min-width:0"><div class="nm">${a?.display_name || 'You'}</div><div class="muted" style="font-size:.7rem">You</div></div><span class="sc" id="my-sc">${fmtNum(myScore)}</span></div>
      <div class="vs-timer ${m.status === 'playing' && left < 10000 ? 'low' : ''}" id="vs-timer">${m.status === 'playing' || m.status === 'finished' ? fmtTime(Math.ceil(left / 1000) * 1000) : '⚔️'}</div>
      <div class="vs-player right ${(b?.score ?? 0) > (myScore ?? 0) ? 'lead' : ''}"><span class="avatar sm">${b?.avatar || '❔'}</span><div class="grow" style="min-width:0"><div class="nm">${b?.display_name || 'Waiting…'}</div><div class="muted" style="font-size:.7rem">${b ? '@' + b.username : ''}</div></div><span class="sc">${fmtNum(b?.score)}</span></div>`);
  }

  async function leave() {
    try { await leaveMatch(id); } catch { /* already gone */ }
    go('arena');
  }

  /* ---------- phases ---------- */
  let searchTimer = null;
  function renderWaiting() {
    clearInterval(searchTimer);
    if (m.kind === 'quick') {
      const t0 = Date.now();
      setHTML(stage, html`<div class="card center stack search-card"><div class="radar" aria-hidden="true"><i></i><i></i><i></i><span>⚔️</span></div>
        <h2>Searching for an opponent…</h2><div class="muted" id="srch-time">0:00</div>
        <p class="muted" id="srch-tip">Matching you with a player who is online right now.</p>
        <button class="btn btn-danger" data-action="leave">Cancel</button></div>`);
      searchTimer = setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000);
        const el = $('#srch-time', root); if (el) el.textContent = fmtTime(sec * 1000);
        const tip = $('#srch-tip', root);
        if (tip && sec === 20) tip.textContent = 'Taking a while… other players may be busy. You can keep waiting or play a Friendly Battle.';
      }, 1000);
      return;
    }
    setHTML(stage, html`<div class="card center stack"><div style="font-size:3rem">⏳</div><h2>Waiting for an opponent…</h2>
      ${m.room_code ? html`<p class="muted">${m.kind === 'invite' ? 'Invitation sent — waiting for your friend to accept' : 'Share this room code with your friend'}</p>
        <div><span class="code-box">${m.room_code}</span></div>
        <div class="row" style="justify-content:center"><button class="btn btn-sm" data-action="copy">📋 Copy code</button></div>` : ''}
      <div class="chip" style="justify-self:center">${m.size}×${m.size} · ${m.duration_sec}s ${m.allow_spectators ? '· friends can watch' : '· no spectators'}</div>
      <button class="btn btn-danger" data-action="leave">Cancel</button></div>`);
  }

  let lobbyGuard = null;
  function renderLobby() {
    clearInterval(searchTimer);
    const a = myP(); const b = oppP();
    if (m.kind === 'quick') {
      setHTML(stage, html`<div class="card center stack vs-splash"><div class="muted">Opponent found!</div>
        <div class="vs-row"><div class="vs-side"><span class="avatar lg">${a?.avatar || '🙂'}</span><b>${a?.display_name}</b></div><div class="vs-badge">VS</div>
          <div class="vs-side"><span class="avatar lg">${b?.avatar || '❔'}</span><b>${b?.display_name}</b></div></div>
        <div class="chip" style="justify-self:center">${b?.ready ? '✓ Both ready — starting…' : 'Waiting for ' + (b?.display_name || 'opponent') + '…'}</div>
        <button class="btn btn-sm btn-danger" data-action="leave">Leave</button></div>`);
      if (!autoReady && !a?.ready) { autoReady = true; setReady(id, true).catch(() => {}); }
      if (!lobbyGuard && !b?.ready) {
        // opponent vanished? give up on them and search again
        lobbyGuard = setTimeout(async () => {
          lobbyGuard = null;
          if (disposed || m.status !== 'lobby' || oppP()?.ready) return;
          toast('Opponent unavailable — searching again…', { icon: '🔄' });
          try { await leaveMatch(id); const nid = await quickMatch(m.size, m.duration_sec); go('arena/match/' + nid); } catch { go('arena'); }
        }, 15000);
      }
      return;
    }
    setHTML(stage, html`<div class="card center stack"><h2>Match lobby</h2>
      <div class="chip" style="justify-self:center">${m.size}×${m.size} · ${m.duration_sec}s · identical tiles for both players</div>
      <div class="grid cols-2">${[a, b].map((p) => html`<div class="item" style="justify-content:center;flex-direction:column;padding:16px"><span class="avatar lg">${p?.avatar || '❔'}</span><b>${p?.display_name}</b>
        <span class="chip ${p?.ready ? 'ok' : ''}">${p?.ready ? '✓ Ready' : 'Not ready'}</span></div>`)}</div>
      <div class="row" style="justify-content:center"><button class="btn ${a?.ready ? '' : 'btn-primary btn-lg'}" data-action="ready">${a?.ready ? 'Cancel ready' : "I'm ready!"}</button>
        <button class="btn btn-danger" data-action="leave">Leave</button></div></div>`);
  }

  function renderCountdown() {
    setHTML(stage, html`<div class="card center" style="min-height:300px;display:grid;place-content:center"><div class="muted">Get ready!</div><div class="count overlay-count" id="cd" style="font-size:7rem;font-weight:900" >…</div></div>`);
    let last = null;
    clearInterval(clockTimer);
    clockTimer = setInterval(async () => {
      const n = Math.ceil((Date.parse(m.starts_at) - serverNow()) / 1000);
      const el = $('#cd', root);
      if (el && n !== last) { last = n; el.textContent = n > 0 ? n : 'GO!'; el.style.animation = 'none'; void el.offsetWidth; el.style.animation = 'count-pop .9s ease-out'; n > 0 ? sound.tick() : sound.go(); }
      if (n <= 0) { clearInterval(clockTimer); try { await advanceMatch(id); await refresh(); } catch { /* retry on next event */ setTimeout(refresh, 500); } }
    }, 100);
  }

  function renderPlaying() {
    clearInterval(clockTimer);
    setHTML(stage, html`<div class="grid cols-2" style="grid-template-columns:minmax(0,2fr) minmax(0,1fr);align-items:start">
      <div class="board-stage" id="stage"><div id="board"></div><div id="overlay-slot"></div></div>
      <div><div class="muted center" style="font-size:.8rem;margin-bottom:6px">${oppP()?.display_name}</div><div id="opp-board"></div></div></div>
      <p class="hint">Arrow keys / WASD / swipe — same tile sequence for both players</p>`);
    const cfg = { size: m.size, seed: Number(m.seed), target: 2048 };
    ctl = new GameController({ boardEl: $('#board', root), inputEl: $('#stage', root), config: cfg, rules: { allowUndo: false, noPause: true }, moves: m.my_log || '' });
    opp = new StaticBoard($('#opp-board', root), m.size);
    if (oppP()?.board) opp.update(oppP().board);
    pusher = throttleTrailing((g) => reportState(id, g.moves, g.score, g.maxTile, g.grid).catch(() => {}), CONFIG.MATCH_PUSH_MS);
    ctl.on('move', ({ res, game }) => {
      $('#my-sc', root).textContent = fmtNum(game.score);
      res.gained ? sound.merge(Math.max(...res.merged.map((x) => x.v))) : sound.move();
      pusher(game);
    });
    ctl.on('invalid', () => shake($('#board', root)));
    ctl.on('end', () => finishMine());
    presence.set('versus', { match: id });
    clearInterval(advTimer);
    advTimer = setInterval(() => advanceMatch(id).then((s) => { if (s === 'finished') refresh(); }).catch(() => {}), 5000);
    clearInterval(clockTimer);
    clockTimer = setInterval(() => {
      const left = Date.parse(m.ends_at) - serverNow();
      const t = $('#vs-timer', root);
      if (t) { t.textContent = fmtTime(Math.ceil(Math.max(0, left) / 1000) * 1000); t.classList.toggle('low', left < 10000); }
      if (left <= 0 && !myDone) finishMine();
    }, 250);
    if (Date.parse(m.ends_at) <= serverNow()) finishMine();
  }

  async function finishMine() {
    if (myDone || !ctl) return;
    myDone = true;
    pusher?.cancel();
    const log = ctl.game.moves; const sc = ctl.game.score;
    ctl.ended = true;
    const ov = h('div', { class: 'overlay' }, h('h2', {}, ctl.game.over ? 'No moves left!' : 'Time!'), h('p', {}, `Your score: ${fmtNum(sc)}`), h('p', { class: 'muted' }, 'Waiting for the final result…'));
    $('#overlay-slot', root)?.appendChild(ov);
    try { await finishMyGame(id, log); } catch (e) { toast(friendlyError(e), { type: 'bad' }); }
    setTimeout(refresh, 400);
  }

  function renderFinished() {
    clearInterval(clockTimer); clearInterval(advTimer);
    ctl?.destroy();
    const a = myP(); const b = oppP();
    const win = m.winner_id === me; const draw = !m.winner_id;
    if (!stage.querySelector('.result-box')) {
      if (win) { sound.win(); confetti(220); } else if (draw) sound.click(); else { sound.lose(); }
    }
    setHTML(stage, html`<div class="card result-box stack ${!win && !draw ? 'defeated' : ''}" id="result">
      <div style="font-size:3.4rem">${win ? '🏆' : draw ? '🤝' : '💀'}</div>
      <h2 class="grad-text">${win ? 'Victory!' : draw ? 'Draw' : 'Defeat'}</h2>
      <p class="muted">${m.end_reason === 'forfeit' ? (win ? 'Your opponent left the match.' : 'You forfeited the match.') : ''}</p>
      <div class="grid cols-2"><div class="stat"><b>${fmtNum(a?.score)}</b><small>You · tile ${a?.max_tile}</small></div><div class="stat"><b>${fmtNum(b?.score)}</b><small>${b?.display_name} · tile ${b?.max_tile}</small></div></div>
      <div class="row" style="justify-content:center"><button class="btn btn-primary btn-lg" data-action="rematch">🔁 Rematch</button><a class="btn" href="#/arena">Back to Arena</a></div>
      <div class="row" style="justify-content:center"><button class="btn btn-sm" data-action="report">🚩 Report</button><button class="btn btn-sm btn-danger" data-action="block">🚫 Block</button></div></div>`);
    presence.set('idle');
  }

  function renderCancelled() {
    clearInterval(clockTimer); clearInterval(advTimer);
    setHTML(stage, html`<div class="card center stack"><div style="font-size:3rem">🚪</div><h2>Match cancelled</h2><a class="btn btn-primary" href="#/arena">Back to Arena</a></div>`);
    presence.set('idle');
  }

  async function refresh() {
    if (disposed) return;
    try { await fetchMatch(); } catch (e) { if (!disposed) { toast(friendlyError(e), { type: 'bad' }); go('arena'); } return; }
    if (!m.is_participant) { go('watch/match/' + id); return; }
    if (m.status !== phase) {
      phase = m.status;
      if (phase === 'waiting') { renderWaiting(); presence.set('match', { match: id }); }
      else if (phase === 'lobby') { renderLobby(); presence.set('match', { match: id }); }
      else if (phase === 'countdown') renderCountdown();
      else if (phase === 'playing') renderPlaying();
      else if (phase === 'finished') renderFinished();
      else renderCancelled();
    } else if (phase === 'lobby') renderLobby();
    else if (phase === 'playing' && opp && oppP()?.board) opp.update(oppP().board);
    else if (phase === 'finished') { /* keep results */ }
    bar();
    if (phase === 'playing' && oppP()?.finished && !myDone && ctl && oppP().verified && m.status === 'playing') { /* opponent done; keep playing until time */ }
  }

  /* ---------- wiring ---------- */
  const refreshSoon = debounce(refresh, 150);
  (await listMessages(id).catch(() => [])).forEach(addMsg);
  const unsub = await subscribeMatch(id, {
    onState: refreshSoon,
    onMessage: (x) => { addMsg(x); if (x.kind === 'emoji' && x.user_id !== me) { floatEmoji($('#float', root)); floatEmoji($('#float', root), x.body); sound.emoji(); } },
  });
  const poll = setInterval(refresh, 4000);
  onAction(root, {
    emoji: (el) => say('emoji', el.dataset.e),
    quick: (el) => say('quick', el.dataset.q),
    ready: () => setReady(id, !myP()?.ready).then(refresh).catch((e) => toast(friendlyError(e), { type: 'bad' })),
    leave: async () => { if (phase === 'playing' && !(await confirmDialog('Forfeit?', 'Leaving now counts as a loss.', 'Forfeit', true))) return; leave(); },
    copy: () => navigator.clipboard?.writeText(m.room_code).then(() => toast('Room code copied', { type: 'ok', icon: '📋' })).catch(() => {}),
    rematch: async () => { try { const nid = await requestRematch(id); go('arena/match/' + nid); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } },
    block: async () => { const o = oppP(); if (o && await confirmDialog('Block ' + o.display_name + '?', 'You will no longer be matched or see their messages.', 'Block', true)) { try { await blockUser(o.user_id); toast('Blocked.', { icon: '🚫' }); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } } },
    report: async () => { const o = oppP(); const r = o && prompt('Why are you reporting ' + o.display_name + '?'); if (r?.trim()) { try { await reportUser(o.user_id, id, r.trim()); toast('Report sent.', { type: 'ok' }); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } } },
  });
  $('#chat-form', root).addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chat-in', root); const v = inp.value.trim();
    if (v) { say('text', v); inp.value = ''; }
  });
  window.addEventListener('keydown', blockArrowScroll);
  await refresh();
  return () => {
    disposed = true; clearInterval(searchTimer); clearTimeout(lobbyGuard); clearInterval(clockTimer); clearInterval(advTimer); clearInterval(poll); unsub(); ctl?.destroy(); pusher?.cancel();
    window.removeEventListener('keydown', blockArrowScroll);
    presence.set('idle');
  };
}

function blockArrowScroll(e) { if (['ArrowUp', 'ArrowDown'].includes(e.key) && e.target.tagName !== 'INPUT') e.preventDefault(); }
