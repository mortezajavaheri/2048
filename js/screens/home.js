import { html, setHTML, onAction } from '../utils/dom.js';
import { getData } from '../services/data.js';
import { getStats, getHistory, dailyRewardStatus, claimDailyReward, getDailyResults } from '../services/local.js';
import { settings, store } from '../services/storage.js';
import { auth } from '../services/auth.js';
import { isOnlineConfigured } from '../config.js';
import { levelProgress, fmtNum } from '../utils/format.js';
import { dailyKey } from '../game/rng.js';
import { bus } from '../utils/bus.js';
import { toast } from '../components/ui.js';
import { confetti } from '../utils/fx.js';
import { sound } from '../services/sound.js';
import { openAuthModal } from '../components/auth-modal.js';
import { startBattle, openFriendlyBattle } from '../components/battle.js';
import { getLeaderboard, claimDailyRewardOnline } from '../services/scores.js';
import { friendlyError } from '../services/supabase.js';

const deco = [['2', 't2'], ['4', 't4'], ['8', 't8'], ['64', 't64'], ['256', 't256'], ['2048', 't2048']];

export default {
  async mount(root) {
    const { modes } = getData();
    let timer;
    const render = async () => {
      const s = getStats();
      const lp = levelProgress(s.xp);
      const reward = dailyRewardStatus();
      const today = getDailyResults()[dailyKey()];
      const resumable = ['classic', 'big5', 'big6'].find((m) => store.get('game:' + m)?.moves);
      const now = new Date();
      const left = 86400000 - (now.getTime() % 86400000);
      const hh = Math.floor(left / 3600000); const mm = Math.floor((left % 3600000) / 60000);
      const name = auth.profile?.display_name || settings.get().nickname;
      setHTML(root, html`
        <section class="hero">
          <div class="tiles-deco" aria-hidden="true">${deco.map(([t, c]) => html`<span style="background:var(--${c})">${t}</span>`)}</div>
          <h1>Hello, <span class="grad-text">${name}</span> 👋</h1>
          <p class="muted" style="max-width:520px">Slide, merge and climb. Play solo anywhere — even offline — or take on friends in the Arena.</p>
          <div class="battle-cta">
            <button class="btn-battle" data-action="battle" aria-label="Battle a random online opponent"><span class="bi">⚔️</span><span>BATTLE</span></button>
            <div class="battle-sub">Play a random opponent online</div>
          </div>
          <div class="hero-actions">
            <button class="btn btn-lg" data-action="friendly">🤝 Friendly Battle</button>
            <a class="btn btn-lg" href="#/play/${resumable || 'classic'}">▶ ${resumable ? 'Resume solo' : 'Play solo'}</a>
            <a class="btn btn-lg" href="#/play/daily">📅 Daily</a>
          </div>
        </section>

        <div class="grid cols-3" style="margin-top:14px">
          <div class="card"><div class="xp-line"><b>Level ${lp.level}</b><span class="muted">${fmtNum(lp.into)} / ${fmtNum(lp.need)} XP</span></div>
            <div class="progress" style="margin-top:8px"><i style="width:${lp.pct}%"></i></div>
            <div class="row" style="margin-top:12px">${reward.canClaim
              ? html`<button class="btn btn-gold btn-sm reward-pill" data-action="reward">🎁 Claim daily reward</button>`
              : html`<span class="chip ok">✓ Reward claimed · streak ${reward.streak}🔥</span>`}</div></div>
          <div class="card"><h3>📅 Daily Puzzle</h3>
            ${today ? html`<p>Your score: <b>${fmtNum(today.score)}</b> · tile ${today.maxTile}</p>` : html`<p class="muted">Same board for everyone. One scored try.</p>`}
            <p class="muted" style="font-size:.8rem">Next puzzle in ${hh}h ${mm}m</p>
            <a class="btn btn-sm btn-primary" href="#/play/daily">${today ? 'Practice' : 'Play now'}</a>
            <a class="btn btn-sm" href="#/leaderboard?mode=daily&scope=day">Compare</a></div>
          <div class="card" id="online-card"></div>
        </div>

        <div class="grid cols-3" style="margin-top:14px">
          <div class="card stat"><b>${fmtNum(s.bestScore)}</b><small>Best score</small></div>
          <div class="card stat"><b>${s.bestTile || '—'}</b><small>Highest tile</small></div>
          <div class="card stat"><b>${fmtNum(s.gamesPlayed)}</b><small>Games played</small></div>
        </div>

        <div class="section-title" style="margin-top:22px">Game modes</div>
        <div class="grid auto">${modes.map((m) => html`<a class="mode-card" style="--mc:${m.color}" href="#/${m.id === 'versus' ? 'arena' : 'play/' + m.id}">
          <span class="ico">${m.icon}</span><b>${m.name}</b><span>${m.desc}</span></a>`)}</div>

        ${getHistory().length ? html`<div class="section-title" style="margin-top:22px">Recent games</div>
          <div class="list">${getHistory().slice(0, 4).map((g) => html`<div class="item"><span style="font-size:1.4rem">${modes.find((m) => m.id === g.mode)?.icon || '🎮'}</span>
            <div class="meta"><b>${fmtNum(g.score)} pts</b><small>${modes.find((m) => m.id === g.mode)?.name || g.mode} · tile ${g.maxTile} · ${g.moves} moves</small></div></div>`)}</div>` : ''}`);
      renderOnline();
    };

    async function renderOnline() {
      const el = root.querySelector('#online-card');
      if (!el) return;
      if (!isOnlineConfigured()) { setHTML(el, html`<h3>🌐 Online Arena</h3><p class="muted">Not configured on this server. Personal Mode is fully available.</p>`); return; }
      if (!auth.user) { setHTML(el, html`<h3>🌐 Online Arena</h3><p class="muted">Sign in for leaderboards, friends, live spectating and multiplayer.</p><button class="btn btn-primary btn-sm" data-action="login">Sign in / Register</button>`); return; }
      setHTML(el, html`<h3>🏆 Top players</h3><div class="skeleton" style="height:70px"></div>`);
      try {
        const rows = (await getLeaderboard({ limit: 3 })) || [];
        setHTML(el, html`<h3>🏆 Top players</h3>${rows.length ? rows.map((r) => html`<div class="row between"><span>${['🥇', '🥈', '🥉'][r.rank - 1]} ${r.avatar} ${r.username}</span><b>${fmtNum(r.best_score)}</b></div>`) : html`<p class="muted">No scores yet — be the first!</p>`}<a class="btn btn-sm" href="#/leaderboard">See all</a>`);
      } catch { setHTML(el, html`<h3>🏆 Top players</h3><p class="muted">Leaderboard unavailable right now.</p>`); }
    }

    await render();
    onAction(root, {
      login: () => openAuthModal('login'),
      battle: (el) => startBattle(el),
      friendly: () => openFriendlyBattle(),
      reward: async () => {
        let r = claimDailyReward();
        if (auth.user) { try { await claimDailyRewardOnline(); } catch (e) { if (!String(e.message).includes('already_claimed')) toast(friendlyError(e), { type: 'bad' }); } }
        if (r) { sound.achievement(); confetti(120); toast(`+${r.xp} XP — streak ${r.streak} day${r.streak > 1 ? 's' : ''}!`, { icon: '🎁', type: 'ok' }); }
        render();
      },
    });
    const off = [bus.on('auth', render), bus.on('stats', () => {})];
    timer = setInterval(render, 60000);
    return () => { clearInterval(timer); off.forEach((f) => f()); };
  },
};
