import { html, setHTML, onAction } from '../utils/dom.js';
import { settings } from '../services/storage.js';
import { getData } from '../services/data.js';
import { getStats, exportAll, importAll, resetAllLocal } from '../services/local.js';
import { levelForXp } from '../utils/format.js';
import { sound } from '../services/sound.js';
import { toast, confirmDialog } from '../components/ui.js';
import { isOnlineConfigured } from '../config.js';
import { auth, signOut } from '../services/auth.js';
import { openAuthModal } from '../components/auth-modal.js';

export default {
  mount(root) {
    const render = () => {
      const s = settings.get();
      const lvl = levelForXp(getStats().xp) + (auth.profile?.level ? Math.max(0, auth.profile.level - 1) : 0);
      const { skins } = getData();
      setHTML(root, html`<div class="section-title">⚙️ Settings</div>
      <div class="grid cols-2">
        <div class="card"><h3>🎨 Appearance</h3>
          <div class="field"><label for="s-theme">Theme</label><select class="input" id="s-theme" data-k="theme">
            ${[['dark', 'Dark'], ['light', 'Light'], ['auto', 'Match system']].map(([v, l]) => html`<option value="${v}" ${s.theme === v ? 'selected' : ''}>${l}</option>`)}</select></div>
          <div class="field"><label for="s-skin">Tile skin <span class="muted">(unlocked by level — you are level ${lvl})</span></label><select class="input" id="s-skin" data-k="skin">
            ${skins.map((k) => html`<option value="${k.id}" ${s.skin === k.id ? 'selected' : ''} ${k.level > lvl ? 'disabled' : ''}>${k.name}${k.level > lvl ? ` — level ${k.level}` : ''}</option>`)}</select></div>
          <div class="field"><label for="s-motion">Animations</label><select class="input" id="s-motion" data-k="motion">
            ${[['auto', 'Follow system reduced-motion'], ['reduce', 'Reduce motion'], ['full', 'Always animate']].map(([v, l]) => html`<option value="${v}" ${s.motion === v ? 'selected' : ''}>${l}</option>`)}</select></div></div>
        <div class="card"><h3>🔊 Sound</h3>
          <label class="switch"><span>Sound effects</span><input type="checkbox" data-k="sfx" ${s.sfx ? 'checked' : ''}></label>
          <div class="field"><label for="s-sv">Effects volume</label><input type="range" id="s-sv" min="0" max="1" step="0.05" value="${s.sfxVolume}" data-k="sfxVolume"></div>
          <label class="switch"><span>Background music</span><input type="checkbox" data-k="music" ${s.music ? 'checked' : ''}></label>
          <div class="field"><label for="s-mv">Music volume</label><input type="range" id="s-mv" min="0" max="1" step="0.05" value="${s.musicVolume}" data-k="musicVolume"></div>
          <label class="switch"><span>Vibration (mobile)</span><input type="checkbox" data-k="haptics" ${s.haptics ? 'checked' : ''}></label>
          <button class="btn btn-sm" data-action="test">▶ Test sound</button></div>
        <div class="card"><h3>🌐 Online</h3>
          ${isOnlineConfigured() ? html`
            <label class="switch"><span>Submit scores to leaderboards when signed in</span><input type="checkbox" data-k="submitOnline" ${s.submitOnline ? 'checked' : ''}></label>
            <div class="field"><label for="s-vis">Who can watch my live games</label><select class="input" id="s-vis" data-k="visibility">
              ${[['private', 'Only me'], ['friends', 'Friends'], ['public', 'Everyone signed in']].map(([v, l]) => html`<option value="${v}" ${s.visibility === v ? 'selected' : ''}>${l}</option>`)}</select></div>
            ${auth.user ? html`<button class="btn btn-sm btn-danger" data-action="logout">Sign out</button>` : html`<button class="btn btn-primary btn-sm" data-action="login">Sign in / Register</button>`}`
            : html`<p class="muted">Online features are not configured on this server. Everything else works offline.</p>`}</div>
        <div class="card"><h3>💾 Your data</h3>
          <p class="muted" style="font-size:.85rem">Personal Mode data lives in this browser only.</p>
          <div class="row"><button class="btn btn-sm" data-action="export">⬇ Export</button>
            <label class="btn btn-sm" for="imp">⬆ Import</label><input type="file" id="imp" accept="application/json" class="sr-only">
            <button class="btn btn-sm btn-danger" data-action="reset">🗑 Reset local data</button></div></div>
      </div>`);
    };
    render();
    const onChange = (e) => {
      const k = e.target.dataset?.k;
      if (!k) return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'range' ? Number(e.target.value) : e.target.value;
      settings.set({ [k]: v });
      if (k === 'sfx' || k === 'sfxVolume') sound.click();
    };
    root.addEventListener('change', onChange);
    root.addEventListener('input', (e) => { if (e.target.type === 'range') onChange(e); });
    root.addEventListener('change', async (e) => {
      if (e.target.id !== 'imp' || !e.target.files[0]) return;
      try { importAll(JSON.parse(await e.target.files[0].text())); toast('Data imported.', { type: 'ok', icon: '✅' }); }
      catch { toast('That file is not a valid backup.', { type: 'bad', icon: '⚠️' }); }
    });
    onAction(root, {
      test: () => { sound.unlock(); sound.merge(64); setTimeout(() => sound.win(), 300); },
      login: () => openAuthModal('login'),
      logout: async () => { await signOut(); render(); },
      export: () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(exportAll(), null, 2)], { type: 'application/json' }));
        const a = Object.assign(document.createElement('a'), { href: url, download: '2048-arena-backup.json' });
        a.click(); URL.revokeObjectURL(url);
      },
      reset: async () => { if (await confirmDialog('Reset local data?', 'Stats, history, achievements and saved games on this device will be erased.', 'Erase', true)) { resetAllLocal(); toast('Local data erased.', { icon: '🗑' }); } },
    });
  },
};
