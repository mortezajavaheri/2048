import { html, setHTML, onAction, debounce, $ } from '../utils/dom.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { listFriends, listRequests, searchUsers, sendRequest, respondRequest, cancelRequest, removeFriend, blockUser, unblockUser, listBlocked, reportUser, getProfile, getUserAchievements } from '../services/social.js';
import { inviteFriend } from '../services/matches.js';
import { friendlyError } from '../services/supabase.js';
import { openAuthModal } from '../components/auth-modal.js';
import { toast, confirmDialog, openModal } from '../components/ui.js';
import { ACTIVITY_LABELS, timeAgo, fmtNum } from '../utils/format.js';
import { bus } from '../utils/bus.js';
import { go } from '../router.js';
import { getData } from '../services/data.js';

export default {
  async mount(root) {
    if (!isOnlineConfigured() || !auth.user) {
      setHTML(root, html`<div class="empty"><div class="big">👥</div><h2>Friends live in the Arena</h2>
        <p>${isOnlineConfigured() ? 'Sign in to add friends, see what they are playing and watch their games live.' : 'Online features are not configured on this server.'}</p>
        ${isOnlineConfigured() ? html`<button class="btn btn-primary" data-action="login">Sign in / Register</button>` : ''}</div>`);
      onAction(root, { login: () => openAuthModal('login') });
      const off = bus.on('auth', () => { if (auth.user) location.reload(); });
      return off;
    }
    let tab = 'friends'; let disposed = false;
    const data = { friends: [], req: { incoming: [], outgoing: [] }, blocked: [], results: [], q: '' };

    const draw = () => {
      const online = data.friends.filter((f) => f.online).length;
      const status = (f) => (f.online ? (f.activity && f.activity !== 'idle' ? 'play' : 'on') : '');
      setHTML(root, html`<div class="section-title">👥 Friends <span class="chip ok">${online} online</span></div>
        <div class="tabs">
          <button class="tab ${tab === 'friends' ? 'active' : ''}" data-action="tab" data-v="friends">Friends (${data.friends.length})</button>
          <button class="tab ${tab === 'requests' ? 'active' : ''}" data-action="tab" data-v="requests">Requests ${data.req.incoming.length ? `(${data.req.incoming.length})` : ''}</button>
          <button class="tab ${tab === 'search' ? 'active' : ''}" data-action="tab" data-v="search">🔍 Find players</button>
          <button class="tab ${tab === 'blocked' ? 'active' : ''}" data-action="tab" data-v="blocked">Blocked</button></div>
        ${tab === 'friends' ? (data.friends.length ? html`<div class="list">${data.friends.map((f) => html`<div class="item">
            <span class="avatar">${f.avatar}<i class="status ${status(f)}"></i></span>
            <div class="meta"><b>${f.display_name} <span class="muted" style="font-weight:400">@${f.username}</span></b>
              <small>${f.online ? ACTIVITY_LABELS[f.activity] || 'Online' : 'Offline · last seen ' + timeAgo(f.last_active_at)} · Lv ${f.level}</small></div>
            ${f.watch_session ? html`<button class="btn btn-sm btn-gold" data-action="watch-s" data-id="${f.watch_session}">👁 WATCH</button>` : ''}
            ${f.watch_match ? html`<button class="btn btn-sm btn-gold" data-action="watch-m" data-id="${f.watch_match}">👁 WATCH</button>` : ''}
            ${f.online ? html`<button class="btn btn-sm" data-action="invite" data-id="${f.friend_id}">⚔️ Invite</button>` : ''}
            <button class="btn btn-sm" data-action="profile" data-id="${f.friend_id}">Profile</button>
            <button class="btn btn-sm btn-icon" data-action="remove" data-id="${f.friend_id}" data-n="${f.display_name}" aria-label="Remove friend" title="Remove">✕</button></div>`)}</div>`
          : html`<div class="empty"><div class="big">🫂</div><p>No friends yet. Find players and send a request!</p><button class="btn btn-primary" data-action="tab" data-v="search">Find players</button></div>`) : ''}
        ${tab === 'requests' ? html`<h3>Incoming</h3><div class="list">${data.req.incoming.length ? data.req.incoming.map((r) => html`<div class="item"><span class="avatar">${r.user?.avatar}</span>
            <div class="meta"><b>${r.user?.display_name}</b><small>@${r.user?.username} · ${timeAgo(r.created_at)}</small></div>
            <button class="btn btn-sm btn-primary" data-action="accept" data-id="${r.id}">Accept</button><button class="btn btn-sm" data-action="reject" data-id="${r.id}">Reject</button></div>`) : html`<div class="muted">None</div>`}</div>
          <h3 style="margin-top:16px">Sent</h3><div class="list">${data.req.outgoing.length ? data.req.outgoing.map((r) => html`<div class="item"><span class="avatar">${r.user?.avatar}</span>
            <div class="meta"><b>${r.user?.display_name}</b><small>@${r.user?.username} · pending</small></div><button class="btn btn-sm" data-action="cancel" data-id="${r.id}">Cancel</button></div>`) : html`<div class="muted">None</div>`}</div>` : ''}
        ${tab === 'search' ? html`<div class="field"><label for="q">Search by username or name</label><input class="input" id="q" maxlength="30" value="${data.q}" placeholder="at least 2 letters" autocomplete="off"></div>
          <div class="list" id="results">${data.results.map((u) => html`<div class="item"><span class="avatar">${u.avatar}</span>
            <div class="meta"><b>${u.display_name}</b><small>@${u.username} · Lv ${u.level}</small></div>
            ${u.relation === 'none' ? html`<button class="btn btn-sm btn-primary" data-action="add" data-id="${u.id}">Add friend</button>`
              : html`<span class="chip">${{ friend: '✓ Friends', pending_out: 'Request sent', pending_in: 'Wants to be friends' }[u.relation]}</span>`}</div>`)}</div>` : ''}
        ${tab === 'blocked' ? html`<div class="list">${data.blocked.length ? data.blocked.map((u) => html`<div class="item"><span class="avatar">${u.avatar}</span><div class="meta"><b>${u.display_name}</b><small>@${u.username}</small></div>
          <button class="btn btn-sm" data-action="unblock" data-id="${u.id}">Unblock</button></div>`) : html`<div class="empty">You have not blocked anyone.</div>`}</div>` : ''}`);
      const q = $('#q', root);
      if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); q.addEventListener('input', onSearch); }
    };

    const refresh = async () => {
      try {
        const [f, r, b] = await Promise.all([listFriends(), listRequests(), listBlocked()]);
        if (disposed) return;
        data.friends = f || []; data.req = r; data.blocked = b;
      } catch (e) { toast(friendlyError(e), { type: 'bad' }); }
      if (!(tab === 'search' && document.activeElement?.id === 'q')) draw();
    };
    const onSearch = debounce(async (e) => {
      data.q = e.target.value.trim();
      if (data.q.length < 2) { data.results = []; } else { try { data.results = (await searchUsers(data.q)) || []; } catch (ex) { toast(friendlyError(ex), { type: 'bad' }); } }
      const list = $('#results', root);
      if (list) { const keep = data.q; draw(); const nq = $('#q', root); nq.value = keep; }
    }, 350);

    const act = async (fn, okMsg) => {
      try { await fn(); if (okMsg) toast(okMsg, { type: 'ok', icon: '✅' }); } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '⚠️' }); }
      await refresh();
    };

    onAction(root, {
      tab: (el) => { tab = el.dataset.v; draw(); },
      add: (el) => act(async () => { await sendRequest(el.dataset.id); data.results = await searchUsers(data.q); }, 'Friend request sent!'),
      accept: (el) => act(() => respondRequest(el.dataset.id, true), 'You are now friends!'),
      reject: (el) => act(() => respondRequest(el.dataset.id, false)),
      cancel: (el) => act(() => cancelRequest(el.dataset.id)),
      unblock: (el) => act(() => unblockUser(el.dataset.id), 'Unblocked.'),
      remove: async (el) => { if (await confirmDialog('Remove friend?', `Remove ${el.dataset.n} from your friends?`, 'Remove', true)) act(() => removeFriend(el.dataset.id)); },
      'watch-s': (el) => go('watch/session/' + el.dataset.id),
      'watch-m': (el) => go('watch/match/' + el.dataset.id),
      invite: (el) => act(async () => { const id = await inviteFriend(el.dataset.id); toast('Invitation sent — waiting for your friend…', { icon: '⚔️' }); go('arena/match/' + id); }),
      profile: async (el) => {
        const id = el.dataset.id;
        const [p, ach] = await Promise.all([getProfile(id), getUserAchievements(id)]);
        const f = data.friends.find((x) => x.friend_id === id);
        const m = openModal(html`<div class="center"><span class="avatar lg" style="margin:0 auto">${p.avatar}</span><h2 style="margin-top:8px">${p.display_name}</h2>
          <p class="muted">@${p.username} · Level ${p.level}</p><p>${p.bio}</p>
          <div class="grid cols-3"><div class="stat"><b>${fmtNum(p.best_score)}</b><small>Best</small></div><div class="stat"><b>${p.best_tile}</b><small>Top tile</small></div><div class="stat"><b>${p.wins}-${p.losses}</b><small>W-L</small></div></div>
          <p class="muted">${f?.online ? ACTIVITY_LABELS[f.activity] || 'Online' : 'Offline'} · 🏅 ${ach.length} badges · ${p.games_played} games</p>
          <div class="row" style="justify-content:center"><button class="btn btn-sm btn-danger" data-action="block">Block</button><button class="btn btn-sm" data-action="report">Report</button></div></div>`);
        onAction(m.el, {
          block: async () => { if (await confirmDialog('Block player?', 'They will be removed from your friends and cannot contact you.', 'Block', true)) { m.close(); act(() => blockUser(id), 'Player blocked.'); } },
          report: async () => { const r = prompt('Why are you reporting this player?'); if (r?.trim()) { try { await reportUser(id, null, r.trim()); toast('Report sent. Thank you.', { type: 'ok' }); } catch (e) { toast(friendlyError(e), { type: 'bad' }); } } },
        });
      },
    });
    await refresh();
    const reload = debounce(refresh, 500);
    const offs = [bus.on('presence', reload), bus.on('friends-changed', reload)];
    const poll = setInterval(refresh, 30000);
    void getData;
    return () => { disposed = true; clearInterval(poll); offs.forEach((o) => o()); };
  },
};
export { go };
