// Navigation, top-bar controls, notification bell.
import { html, h, raw, setHTML, onAction, $ } from '../utils/dom.js';
import { auth, signOut } from '../services/auth.js';
import { settings } from '../services/storage.js';
import { sound } from '../services/sound.js';
import { notes, markRead, dismiss } from '../services/notifications.js';
import { respondRequest } from '../services/social.js';
import { acceptInvite, rejectInvite, requestRematch } from '../services/matches.js';
import { isOnlineConfigured } from '../config.js';
import { bus } from '../utils/bus.js';
import { go } from '../router.js';
import { openAuthModal } from './auth-modal.js';
import { toast } from './ui.js';
import { friendlyError } from '../services/supabase.js';
import { timeAgo } from '../utils/format.js';

const ITEMS = [
  ['home', '🏠', 'Home'], ['play', '🎮', 'Play'], ['arena', '⚔️', 'Arena'], ['friends', '👥', 'Friends'],
  ['leaderboard', '🏆', 'Ranks'], ['profile', '🙂', 'Profile'], ['achievements', '🏅', 'Badges'], ['stats', '📊', 'Stats'], ['settings', '⚙️', 'Settings'],
];

let activeName = 'home';

export function renderNav() {
  const nav = $('#nav');
  const pending = notes.list.filter((n) => !n.read && n.type === 'friend_request').length;
  setHTML(nav, html`${ITEMS.map(([id, ico, label]) => html`
    <a href="#/${id}" class="${id === activeName ? 'active' : ''}" ${raw(id === activeName ? 'aria-current="page"' : '')}>
      <span class="ico" aria-hidden="true">${ico}</span><span class="lbl">${label}</span>
      ${id === 'friends' && pending ? html`<span class="dot">${pending}</span>` : ''}</a>`)}`);
}

export function renderTopbar() {
  const right = $('#topbar-right');
  const s = settings.get();
  const unread = notes.list.filter((n) => !n.read).length;
  const p = auth.profile;
  setHTML(right, html`
    ${auth.user ? html`<div class="notif-wrap"><button class="btn btn-icon" data-action="bell" aria-label="Notifications">🔔${unread ? html`<span class="badge-count">${unread}</span>` : ''}</button><div id="notif-panel"></div></div>` : ''}
    <button class="btn btn-icon" data-action="sound" aria-label="Toggle sound" title="Sound">${s.sfx ? '🔊' : '🔇'}</button>
    <button class="btn btn-icon" data-action="theme" aria-label="Toggle theme" title="Theme">${document.documentElement.dataset.theme === 'dark' ? '🌙' : '☀️'}</button>
    ${auth.user ? html`<a class="user-chip" href="#/profile"><span class="avatar sm">${p?.avatar || '🦊'}</span><span class="nm">${p?.display_name || 'Player'}</span></a>`
      : (isOnlineConfigured() ? html`<button class="btn btn-primary btn-sm" data-action="login">Sign in</button>` : '')}`);
}

function renderPanel() {
  const panel = $('#notif-panel');
  if (!panel) return;
  const list = notes.list;
  setHTML(panel, html`<div class="notif-panel" role="menu">
    <div class="row between" style="padding:4px 6px"><b>Notifications</b><button class="btn btn-sm" data-action="read-all">Mark all read</button></div>
    ${list.length ? list.map((n) => html`<div class="item" style="margin-top:6px;${n.read ? 'opacity:.65' : ''}">
        <div class="meta"><b style="white-space:normal">${n.title}</b><small style="white-space:normal">${n.body} · ${timeAgo(n.created_at)}</small>
        ${n.type === 'friend_request' && n.data?.request_id ? html`<div class="row" style="margin-top:6px"><button class="btn btn-sm btn-primary" data-action="fr-yes" data-id="${n.id}" data-rid="${n.data.request_id}">Accept</button><button class="btn btn-sm" data-action="fr-no" data-id="${n.id}" data-rid="${n.data.request_id}">Reject</button></div>` : ''}
        ${n.type === 'match_invite' && n.data?.match_id ? html`<div class="row" style="margin-top:6px"><button class="btn btn-sm btn-primary" data-action="inv-yes" data-id="${n.id}" data-m="${n.data.match_id}">Accept</button><button class="btn btn-sm" data-action="inv-no" data-id="${n.id}" data-m="${n.data.match_id}">Decline</button></div>` : ''}
        ${n.type === 'rematch' && n.data?.match_id ? html`<div class="row" style="margin-top:6px"><button class="btn btn-sm btn-primary" data-action="inv-yes" data-id="${n.id}" data-m="${n.data.match_id}">Join rematch</button></div>` : ''}
        </div><button class="btn btn-sm btn-icon" data-action="del" data-id="${n.id}" aria-label="Dismiss">✕</button></div>`)
      : html`<div class="empty">All caught up ✨</div>`}</div>`);
}

export function initNav() {
  renderNav(); renderTopbar();
  const top = $('#topbar-right');
  const attempt = async (fn, id) => {
    try { await fn(); } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '⚠️' }); }
    if (id) await dismiss(id);
  };
  onAction(top, {
    bell: () => { const p = $('#notif-panel'); if (p.firstChild) p.replaceChildren(); else { renderPanel(); } },
    'read-all': () => markRead(notes.list.filter((n) => !n.read).map((n) => n.id)),
    sound: () => { settings.set({ sfx: !settings.get().sfx }); sound.click(); },
    theme: () => { const cur = document.documentElement.dataset.theme; settings.set({ theme: cur === 'dark' ? 'light' : 'dark' }); },
    login: () => openAuthModal('login'),
    del: (el) => dismiss(el.dataset.id),
    'fr-yes': (el) => attempt(() => respondRequest(el.dataset.rid, true), el.dataset.id).then(() => bus.emit('friends-changed')),
    'fr-no': (el) => attempt(() => respondRequest(el.dataset.rid, false), el.dataset.id),
    'inv-yes': (el) => attempt(async () => {
      const id = el.dataset.m;
      try { await acceptInvite(id); } catch (e) { if (!String(e.message).includes('already')) throw e; }
      go('arena/match/' + id);
    }, el.dataset.id),
    'inv-no': (el) => attempt(() => rejectInvite(el.dataset.m), el.dataset.id),
  });
  const refresh = () => {
    const open = !!$('#notif-panel')?.firstChild;
    renderTopbar(); renderNav();
    if (open) renderPanel();
  };
  bus.on('notes', refresh);
  bus.on('auth', refresh);
  bus.on('settings', renderTopbar);
  bus.on('route', (r) => { activeName = r.name === 'watch' ? 'friends' : r.name; renderNav(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.notif-wrap')) $('#notif-panel')?.replaceChildren(); });
}
export { signOut, h };
