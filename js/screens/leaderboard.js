import { html, setHTML, onAction, debounce } from '../utils/dom.js';
import { getLeaderboard, subscribeScores } from '../services/scores.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { fmtNum } from '../utils/format.js';
import { friendlyError } from '../services/supabase.js';
import { openAuthModal } from '../components/auth-modal.js';
import { bus } from '../utils/bus.js';

const SCOPES = [['all', 'All-time'], ['week', 'Weekly'], ['day', 'Daily']];
const MODES = [['all', 'All'], ['classic', 'Classic'], ['time60', 'Time 60s'], ['time120', 'Time 120s'], ['big5', 'Big 5×5'], ['big6', 'Big 6×6'], ['daily', 'Daily puzzle'], ['versus', 'Versus']];

export default {
  async mount(root, route) {
    if (!isOnlineConfigured()) {
      setHTML(root, html`<div class="empty"><div class="big">🏆</div><h2>Leaderboards are online-only</h2><p>This server has no Online Arena configured. Personal bests are on your Stats page.</p><a class="btn btn-primary" href="#/stats">Open my stats</a></div>`);
      return;
    }
    const st = { scope: route.query.get('scope') || 'all', mode: route.query.get('mode') || 'all', friends: false };
    let prevRank = new Map(); let prevPos = new Map(); let disposed = false; let first = true;

    setHTML(root, html`<div class="section-title">🏆 Leaderboard <span class="chip" id="live">● live</span></div>
      <div class="tabs" id="t-scope"></div><div class="tabs" id="t-mode"></div><div id="board"></div>`);
    const tabs = () => {
      setHTML(root.querySelector('#t-scope'), html`${SCOPES.map(([v, l]) => html`<button class="tab ${st.scope === v ? 'active' : ''}" data-action="scope" data-v="${v}">${l}</button>`)}
        <button class="tab ${st.friends ? 'active' : ''}" data-action="friends">👥 Friends only</button>`);
      setHTML(root.querySelector('#t-mode'), html`${MODES.map(([v, l]) => html`<button class="chip ${st.mode === v ? 'on' : ''}" style="cursor:pointer" data-action="mode" data-v="${v}">${l}</button>`)}`);
    };

    async function load() {
      const box = root.querySelector('#board');
      if (!box) return;
      let rows;
      try { rows = (await getLeaderboard({ scope: st.scope, mode: st.mode, friends: st.friends, limit: 50 })) || []; }
      catch (e) { if (!disposed) setHTML(box, html`<div class="empty"><div class="big">📡</div><p>${friendlyError(e)}</p></div>`); return; }
      if (disposed) return;
      const top = rows.slice(0, 3); const rest = rows.slice(3);
      // FLIP: remember positions before re-render
      const before = new Map([...box.querySelectorAll('[data-uid]')].map((el) => [el.dataset.uid, el.getBoundingClientRect().top]));
      const me = auth.user?.id;
      const row = (r) => html`<div class="lb-row rank-move ${r.rank <= 3 ? 'top3 r' + r.rank : ''} ${r.user_id === me ? 'me' : ''}" data-uid="${r.user_id}">
        <div class="rank">${r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}</div><span class="avatar sm">${r.avatar}</span>
        <div style="min-width:0"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${r.display_name}</b><span class="sub">@${r.username} · Lv ${r.level}</span></div>
        <div class="extra sub">${fmtNum(r.games_played)} games · 🏅 ${r.achievements}</div>
        <div class="sc">${fmtNum(r.best_score)}</div></div>`;
      setHTML(box, rows.length ? html`
        <div class="podium">${[top[1], top[0], top[2]].map((r) => r ? html`<div class="pod r${r.rank}" data-uid="${r.user_id}">${r.rank === 1 ? html`<span class="crown">👑</span>` : ''}
          <span class="avatar ${r.rank === 1 ? 'lg' : ''}">${r.avatar}</span><div class="nm">${r.display_name}</div><div class="sc">${fmtNum(r.best_score)}</div>
          <div class="bar podium-bar">${r.rank}</div></div>` : html`<div></div>`)}</div>
        <div class="list">${rows.slice(0, 10).map(row)}</div>
        ${rest.length > 7 ? html`<h3 style="margin:18px 0 8px" class="muted">Rank 11–${rows.length}</h3><div class="list">${rows.slice(10).map(row)}</div>` : ''}`
        : html`<div class="empty"><div class="big">🕳️</div><p>No scores here yet. Play a ranked game while signed in!</p><a class="btn btn-primary" href="#/play/classic">Play now</a></div>`);
      if (!first) {
        box.querySelectorAll('.lb-row[data-uid]').forEach((el) => {
          const old = before.get(el.dataset.uid);
          const moved = old !== undefined ? old - el.getBoundingClientRect().top : 0;
          const prev = prevRank.get(el.dataset.uid);
          if (moved) { el.animate([{ transform: `translateY(${moved}px)` }, { transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2,.9,.3,1)' }); }
          if (prev === undefined || prev !== rows.find((r) => r.user_id === el.dataset.uid)?.rank) el.classList.add('flash');
        });
      }
      first = false;
      prevRank = new Map(rows.map((r) => [r.user_id, r.rank]));
      void prevPos;
    }

    const reload = debounce(load, 600);
    tabs(); await load();
    onAction(root, {
      scope: (el) => { st.scope = el.dataset.v; first = true; tabs(); load(); },
      mode: (el) => { st.mode = el.dataset.v; first = true; tabs(); load(); },
      friends: () => { if (!auth.user) return openAuthModal('login'); st.friends = !st.friends; first = true; tabs(); load(); },
    });
    const unsub = await subscribeScores(() => reload());
    const poll = setInterval(load, 30000);
    const off = bus.on('auth', () => load());
    return () => { disposed = true; unsub(); clearInterval(poll); off(); };
  },
};
