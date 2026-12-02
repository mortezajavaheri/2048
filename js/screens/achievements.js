import { html, setHTML } from '../utils/dom.js';
import { getData } from '../services/data.js';
import { getStats, getUnlocked } from '../services/local.js';
import { auth } from '../services/auth.js';
import { myOnlineAchievements } from '../services/scores.js';
import { getProfile } from '../services/social.js';
import { fmtNum } from '../utils/format.js';

export default {
  async mount(root) {
    const { achievements } = getData();
    const stats = getStats();
    const local = getUnlocked();
    let online = {}; let prof = null;
    if (auth.user) {
      try {
        (await myOnlineAchievements()).forEach((a) => { online[a.code] = a.unlocked_at; });
        prof = await getProfile(auth.user.id);
      } catch { /* offline */ }
    }
    const onlineStat = { wins: prof?.wins ?? 0, beatFriend: online.beat_friend ? 1 : 0 };
    const rows = achievements.map((a) => {
      const done = !!(a.scope === 'online' ? online[a.id] : (local[a.id] || online[a.id]));
      const val = a.scope === 'online' ? (onlineStat[a.stat] ?? 0) : (stats[a.stat] ?? 0);
      return { ...a, done, pct: done ? 100 : Math.min(100, (val / a.gte) * 100), val: Math.min(val, a.gte) };
    });
    const total = rows.filter((r) => r.done).length;
    setHTML(root, html`<div class="section-title">🏅 Achievements <span class="chip on">${total}/${rows.length}</span></div>
      ${!auth.user ? html`<p class="muted">Sign in to unlock online-only badges (matches, friends).</p>` : ''}
      <div class="grid auto">${rows.map((a) => html`<div class="card ach ${a.done ? '' : 'locked'}">
        <span class="chip tag">${a.scope === 'online' ? '🌐 Online' : a.scope === 'local' ? '📱 Local' : '✔ Both'}</span>
        <span class="ico ${a.done ? 'unlock-anim' : ''}">${a.icon}</span><b>${a.name}</b>
        <p class="muted" style="font-size:.82rem;margin:4px 0 8px">${a.desc}</p>
        <div class="progress"><i style="width:${a.pct}%"></i></div>
        <small class="muted">${a.done ? 'Unlocked · ' : ''}${fmtNum(a.val)} / ${fmtNum(a.gte)} · +${a.xp} XP</small></div>`)}</div>`);
  },
};
