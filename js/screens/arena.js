// Online Arena lobby: quick match, private rooms, invites, live games, history.
import { html, setHTML, onAction, $, debounce } from '../utils/dom.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { quickMatch, createRoom, joinRoom, inviteFriend, myActiveMatch, leaveMatch, getMatchHistory } from '../services/matches.js';
import { listFriends } from '../services/social.js';
import { friendlyError } from '../services/supabase.js';
import { openAuthModal } from '../components/auth-modal.js';
import { toast } from '../components/ui.js';
import { ACTIVITY_LABELS, fmtNum, timeAgo } from '../utils/format.js';
import { bus } from '../utils/bus.js';
import { go } from '../router.js';
import { mountMatch } from './match.js';
import { startBattle, openFriendlyBattle } from '../components/battle.js';
import { presence } from '../services/presence.js';

export default {
  async mount(root, route) {
    if (!isOnlineConfigured() || !auth.user) {
      setHTML(root, html`<div class="hero"><h1>⚔️ <span class="grad-text">The Arena</span></h1>
        <p class="muted" style="max-width:520px">Quick matches, private rooms, friend invites, live spectating and chat. ${isOnlineConfigured() ? 'Sign in to enter.' : 'Online features are not configured on this server.'}</p>
        <div class="battle-cta"><button class="btn-battle" data-action="battle"><span class="bi">⚔️</span><span>BATTLE</span></button></div>
        <div class="hero-actions">${isOnlineConfigured() ? html`<button class="btn btn-lg" data-action="login">Sign in</button>` : ''}<a class="btn btn-lg" href="#/play">Play solo instead</a></div></div>`);
      onAction(root, { login: () => openAuthModal('login'), battle: (el) => startBattle(el) });
      const off = bus.on('auth', () => { if (auth.user) location.reload(); });
      return off;
    }
    if (route.params[0] === 'match' && route.params[1]) return mountMatch(root, route.params[1]);

    let disposed = false;
    const st = { size: 4, duration: 120, spectators: true, friends: [], active: null, history: [] };
    presence.set('idle');

    const draw = () => {
      const online = st.friends.filter((f) => f.online);
      setHTML(root, html`<div class="section-title">⚔️ Arena</div>
        <section class="hero arena-hero"><div class="battle-cta"><button class="btn-battle" data-action="battle"><span class="bi">⚔️</span><span>BATTLE</span></button>
          <div class="battle-sub">Random online opponent · 4×4 · 2 minutes</div></div>
          <div class="hero-actions"><button class="btn btn-lg" data-action="friendly">🤝 Friendly Battle</button></div></section>
        <h3 style="margin:18px 0 8px" class="muted">More options</h3>
        ${st.active ? html`<div class="card glow" style="margin-bottom:14px"><div class="row between"><div><b>You have a match in progress</b><div class="muted">Pick up where you left off.</div></div>
          <div class="row"><a class="btn btn-primary" href="#/arena/match/${st.active}">Resume</a><button class="btn btn-danger" data-action="leave-active">Leave</button></div></div></div>` : ''}
        <div class="grid cols-2">
          <div class="card stack"><h2>⚡ Custom quick match</h2><p class="muted">Get paired with a random opponent. Same tiles, same clock, best score wins.</p>
            <div class="row"><select class="input" style="width:auto" id="q-size" aria-label="Board size">${[4, 5, 6].map((n) => html`<option value="${n}" ${st.size === n ? 'selected' : ''}>${n}×${n}</option>`)}</select>
            <select class="input" style="width:auto" id="q-dur" aria-label="Duration">${[60, 120, 180].map((n) => html`<option value="${n}" ${st.duration === n ? 'selected' : ''}>${n}s</option>`)}</select></div>
            <button class="btn btn-primary btn-lg" data-action="quick" ${st.active ? 'disabled' : ''}>Find opponent</button></div>
          <div class="card stack"><h2>🔑 Private room</h2><div class="row"><button class="btn" data-action="create" ${st.active ? 'disabled' : ''}>Create room</button>
            <label class="row muted" style="font-size:.85rem"><input type="checkbox" id="q-spec" ${st.spectators ? 'checked' : ''}> Friends can watch</label></div>
            <form id="join-form" class="row" novalidate><input class="input" id="join-code" style="max-width:170px;text-transform:uppercase;letter-spacing:.2em;text-align:center" maxlength="6" placeholder="CODE" aria-label="Room code" autocomplete="off">
            <button class="btn btn-primary" type="submit" ${st.active ? 'disabled' : ''}>Join</button></form></div></div>

        <div class="section-title" style="margin-top:22px">👥 Friends</div>
        ${st.friends.length ? html`<div class="list">${st.friends.map((f) => html`<div class="item"><span class="avatar">${f.avatar}<i class="status ${f.online ? (f.activity && f.activity !== 'idle' ? 'play' : 'on') : ''}"></i></span>
          <div class="meta"><b>${f.display_name}</b><small>${f.online ? ACTIVITY_LABELS[f.activity] || 'Online' : 'Offline'}</small></div>
          ${f.watch_session ? html`<a class="btn btn-sm btn-gold" href="#/watch/session/${f.watch_session}">👁 WATCH</a>` : ''}
          ${f.watch_match ? html`<a class="btn btn-sm btn-gold" href="#/watch/match/${f.watch_match}">👁 WATCH</a>` : ''}
          ${f.online ? html`<button class="btn btn-sm btn-primary" data-action="invite" data-id="${f.friend_id}" ${st.active ? 'disabled' : ''}>⚔️ Invite</button>` : ''}</div>`)}</div>
          ${online.length ? '' : html`<p class="muted" style="margin-top:8px">No friends online right now.</p>`}`
          : html`<div class="empty"><p>Add friends to challenge them and watch their games.</p><a class="btn btn-primary" href="#/friends">Find friends</a></div>`}

        <div class="section-title" style="margin-top:22px">🕘 Recent matches</div>
        <div class="list">${st.history.length ? st.history.map((x) => html`<div class="item"><span class="chip ${x.result === 'win' ? 'ok' : x.result === 'draw' ? 'warn' : 'bad'}">${(x.result || '?').toUpperCase()}</span>
          <div class="meta"><b>${fmtNum(x.my_score)} – ${fmtNum(x.opp_score)} vs ${x.opp_avatar || ''} ${x.opp_name || 'unknown'}</b><small>${x.size}×${x.size} · ${x.duration_sec}s · ${timeAgo(x.finished_at)}</small></div></div>`)
          : html`<div class="muted">No matches yet.</div>`}</div>`);
      $('#join-form', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const code = $('#join-code', root).value.trim();
        await run(() => joinRoom(code));
      });
      $('#q-size', root).addEventListener('change', (e) => { st.size = Number(e.target.value); });
      $('#q-dur', root).addEventListener('change', (e) => { st.duration = Number(e.target.value); });
      $('#q-spec', root).addEventListener('change', (e) => { st.spectators = e.target.checked; });
    };

    async function run(fn) {
      try { const id = await fn(); if (id) go('arena/match/' + id); } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '⚠️' }); refresh(); }
    }

    async function refresh() {
      try {
        const [f, a, h] = await Promise.all([listFriends(), myActiveMatch(), getMatchHistory(8)]);
        if (disposed) return;
        st.friends = f || []; st.active = a; st.history = h || [];
      } catch (e) { if (!disposed) toast(friendlyError(e), { type: 'bad' }); }
      if (!disposed && document.activeElement?.id !== 'join-code') draw();
    }

    onAction(root, {
      battle: (el) => startBattle(el),
      friendly: () => openFriendlyBattle(),
      quick: () => run(() => quickMatch(st.size, st.duration)),
      create: () => run(() => createRoom(true, st.size, st.duration, st.spectators)),
      invite: (el) => run(() => inviteFriend(el.dataset.id, st.size, st.duration, st.spectators)),
      'leave-active': async () => { try { await leaveMatch(st.active); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } refresh(); },
    });
    draw();
    await refresh();
    const reload = debounce(refresh, 800);
    const offs = [bus.on('presence', reload)];
    const poll = setInterval(refresh, 20000);
    return () => { disposed = true; clearInterval(poll); offs.forEach((o) => o()); };
  },
};
