import { html, setHTML, onAction, $ } from '../utils/dom.js';
import { auth, updateProfile, refreshProfile, signOut, setNewPassword } from '../services/auth.js';
import { settings } from '../services/storage.js';
import { getStats, getUnlocked } from '../services/local.js';
import { getData } from '../services/data.js';
import { levelProgress, fmtNum } from '../utils/format.js';
import { isOnlineConfigured } from '../config.js';
import { openAuthModal } from '../components/auth-modal.js';
import { toast } from '../components/ui.js';
import { bus } from '../utils/bus.js';

export default {
  mount(root) {
    const render = () => {
      const { avatars } = getData();
      const s = settings.get();
      const st = getStats();
      const online = !!auth.user && !!auth.profile;
      const p = auth.profile;
      const xp = online ? p.xp : st.xp;
      const lp = levelProgress(xp);
      const avatar = online ? p.avatar : s.avatar;
      const unlockedAvatars = avatars.filter((a) => a.level <= lp.level);
      setHTML(root, html`<div class="section-title">🙂 Profile</div>
        <div class="grid cols-2">
          <div class="card"><div class="row"><span class="avatar lg">${avatar}</span><div class="grow">
            <h2 style="margin:0">${online ? p.display_name : s.nickname}</h2><div class="muted">${online ? '@' + p.username : 'Personal profile (this device)'}</div>
            <div class="xp-line" style="margin-top:8px"><b>Lv ${lp.level}</b><div class="progress grow"><i style="width:${lp.pct}%"></i></div></div>
            <small class="muted">${fmtNum(lp.into)} / ${fmtNum(lp.need)} XP to level ${lp.level + 1}</small></div></div>
            <h3 style="margin-top:16px">Avatar</h3><div class="row">${avatars.map((a) => html`<button class="btn btn-icon ${a.e === avatar ? 'btn-primary' : ''}" data-action="avatar" data-e="${a.e}" ${a.level > lp.level ? 'disabled' : ''} title="${a.level > lp.level ? 'Unlocks at level ' + a.level : ''}">${a.level > lp.level ? '🔒' : a.e}</button>`)}</div>
            <small class="muted">${unlockedAvatars.length}/${avatars.length} unlocked — avatars are cosmetic rewards for leveling up.</small></div>

          <div class="card"><h3>${online ? 'Edit online profile' : 'Nickname'}</h3>
            <form id="pf" novalidate>
              ${online ? html`<div class="field"><label for="pf-user">Username</label><input class="input" id="pf-user" value="${p.username}" disabled><div class="muted" style="font-size:.72rem">Your username is your login and cannot be changed.</div></div>
                <div class="field"><label for="pf-disp">Display name</label><input class="input" id="pf-disp" name="display_name" maxlength="30" value="${p.display_name}"></div>
                <div class="field"><label for="pf-bio">Bio</label><textarea class="input" id="pf-bio" name="bio" maxlength="160" rows="2">${p.bio}</textarea></div>`
                : html`<div class="field"><label for="pf-nick">Nickname</label><input class="input" id="pf-nick" name="nickname" maxlength="20" value="${s.nickname}"></div>`}
              <div class="err" id="pf-err" style="color:var(--danger);min-height:1.2em"></div>
              <button class="btn btn-primary" type="submit">Save</button></form></div>
        </div>

        <div class="grid auto" style="margin-top:14px">
          <div class="card stat"><b>${fmtNum(online ? p.best_score : st.bestScore)}</b><small>Best score</small></div>
          <div class="card stat"><b>${online ? p.best_tile : st.bestTile || '—'}</b><small>Highest tile</small></div>
          <div class="card stat"><b>${fmtNum(online ? p.games_played : st.gamesPlayed)}</b><small>${online ? 'Ranked games' : 'Games'}</small></div>
          <div class="card stat"><b>${online ? `${p.wins}-${p.losses}-${p.draws}` : Object.keys(getUnlocked()).length}</b><small>${online ? 'W-L-D' : 'Badges'}</small></div>
        </div>

        <div class="card" style="margin-top:14px"><h3>🌐 Account</h3>
          ${!isOnlineConfigured() ? html`<p class="muted">Online Arena isn’t configured here. You’re in Personal Mode — everything is saved on this device.</p>`
          : online ? html`<p class="muted">Signed in as <b>@${p.username}</b>.</p>
            <form id="pw" class="row" novalidate><input class="input" style="max-width:260px" type="password" id="pw-new" placeholder="New password" autocomplete="new-password"><button class="btn" type="submit">Change password</button>
            <button class="btn btn-danger" type="button" data-action="logout">Sign out</button></form>`
          : html`<p class="muted">Create a free account to appear on leaderboards, add friends and play multiplayer. Your local progress stays on this device.</p><button class="btn btn-primary" data-action="login">Sign in / Register</button>`}
        </div>`);

      $('#pf', root).addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.target));
        const err = $('#pf-err', root);
        err.textContent = '';
        try {
          if (online) { await updateProfile({ display_name: f.display_name, bio: f.bio }); toast('Profile saved.', { type: 'ok', icon: '✅' }); }
          else {
            const n = (f.nickname || '').trim();
            if (!n || n.length > 20) throw new Error('Nickname must be 1–20 characters.');
            settings.set({ nickname: n }); toast('Nickname saved.', { type: 'ok', icon: '✅' });
          }
        } catch (ex) { err.textContent = ex.message; }
      });
      $('#pw', root)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await setNewPassword($('#pw-new', root).value); toast('Password changed.', { type: 'ok', icon: '🔐' }); $('#pw-new', root).value = ''; }
        catch (ex) { toast(ex.message, { type: 'bad' }); }
      });
    };
    render();
    onAction(root, {
      avatar: async (el) => {
        if (auth.user) { try { await updateProfile({ avatar: el.dataset.e }); } catch (e) { toast(e.message, { type: 'bad' }); } } else settings.set({ avatar: el.dataset.e });
        render();
      },
      login: () => openAuthModal('login'),
      logout: async () => { await signOut(); render(); },
    });
    if (auth.user && !auth.profile) refreshProfile().then(render);
    return bus.on('auth', render);
  },
};
