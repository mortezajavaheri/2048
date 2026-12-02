// Clash-Royale-style entry points: BATTLE (random online opponent) and Friendly Battle (friend / room code).
import { html, onAction, $ } from '../utils/dom.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { quickMatch, myActiveMatch, createRoom, joinRoom, inviteFriend } from '../services/matches.js';
import { listFriends } from '../services/social.js';
import { openAuthModal } from './auth-modal.js';
import { toast, openModal } from './ui.js';
import { friendlyError } from '../services/supabase.js';
import { go } from '../router.js';
import { sound } from '../services/sound.js';
import { ACTIVITY_LABELS } from '../utils/format.js';

function needOnline() {
  if (!isOnlineConfigured()) { toast('Online battles are not available on this server.', { icon: 'ℹ️' }); return false; }
  if (!auth.user) { toast('Create a free account (username + password) to battle.', { icon: '⚔️' }); openAuthModal('register'); return false; }
  return true;
}

/** Find a random opponent (4x4, 120s). Resumes an unfinished match if there is one. */
export async function startBattle(btn) {
  if (!needOnline()) return;
  sound.click(); sound.unlock();
  if (btn) btn.disabled = true;
  try {
    const active = await myActiveMatch();
    go('arena/match/' + (active || await quickMatch(4, 120)));
  } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '⚠️' }); }
  if (btn) btn.disabled = false;
}

/** Friendly battle: invite an online friend, create a room code, or join with a code. */
export async function openFriendlyBattle() {
  if (!needOnline()) return;
  const m = openModal(html`<h2 class="grad-text">🤝 Friendly Battle</h2><p class="muted">Play a friend — no ranking pressure.</p>
    <h3>Invite a friend</h3><div class="list" id="fb-friends"><div class="skeleton" style="height:48px"></div></div>
    <h3 style="margin-top:16px">Room code</h3>
    <div class="row"><button class="btn btn-primary" data-action="create">🔑 Create room</button>
      <form id="fb-join" class="row grow" novalidate><input class="input" id="fb-code" style="max-width:130px;text-transform:uppercase;letter-spacing:.2em;text-align:center" maxlength="6" placeholder="CODE" aria-label="Room code" autocomplete="off"><button class="btn" type="submit">Join</button></form></div>`);
  const go2 = async (fn) => {
    try { const id = await fn(); m.close(); go('arena/match/' + id); } catch (e) { toast(friendlyError(e), { type: 'bad', icon: '⚠️' }); }
  };
  onAction(m.el, {
    create: () => go2(() => createRoom(true, 4, 120, true)),
    invite: (el) => go2(() => inviteFriend(el.dataset.id, 4, 120, true)),
  });
  m.el.querySelector('#fb-join').addEventListener('submit', (e) => { e.preventDefault(); go2(() => joinRoom($('#fb-code', m.el).value)); });
  try {
    const friends = (await listFriends()) || [];
    $('#fb-friends', m.el).innerHTML = (friends.length ? html`${friends.map((f) => html`<div class="item"><span class="avatar sm">${f.avatar}</span>
      <div class="meta"><b>${f.display_name}</b><small>${f.online ? ACTIVITY_LABELS[f.activity] || 'Online' : 'Offline'}</small></div>
      <button class="btn btn-sm btn-primary" data-action="invite" data-id="${f.friend_id}" ${f.online ? '' : 'disabled'}>Invite</button></div>`)}`
      : html`<div class="muted">No friends yet — add some in <a href="#/friends">Friends</a>, or share a room code.</div>`).s;
  } catch (e) { $('#fb-friends', m.el).textContent = friendlyError(e); }
}
