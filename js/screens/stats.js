import { html, setHTML } from '../utils/dom.js';
import { getStats, getHistory } from '../services/local.js';
import { getData } from '../services/data.js';
import { auth } from '../services/auth.js';
import { getMatchHistory } from '../services/matches.js';
import { fmtNum, fmtTime, timeAgo } from '../utils/format.js';

export default {
  async mount(root) {
    const s = getStats();
    const hist = getHistory();
    const { modes } = getData();
    const last = hist.slice(0, 24).reverse();
    const max = Math.max(1, ...last.map((g) => g.score));
    const avg = s.gamesPlayed ? s.totalScore / s.gamesPlayed : 0;
    setHTML(root, html`<div class="section-title">📊 Statistics</div>
      <div class="grid auto">
        ${[['Games played', fmtNum(s.gamesPlayed)], ['Best score', fmtNum(s.bestScore)], ['Highest tile', s.bestTile || '—'], ['Average score', fmtNum(avg)],
          ['Total merges', fmtNum(s.totalMerges)], ['Total moves', fmtNum(s.totalMoves)], ['Time played', fmtTime(s.totalTimeMs)], ['2048 reached', fmtNum(s.wins2048)]]
          .map(([k, v]) => html`<div class="card stat"><b>${v}</b><small>${k}</small></div>`)}</div>
      <div class="card" style="margin-top:14px"><h3>Last ${last.length} scores</h3>
        ${last.length ? html`<div class="bars">${last.map((g) => html`<i style="height:${Math.max(3, (g.score / max) * 100)}%" title="${g.score}"></i>`)}</div>` : html`<div class="empty">Play a game to see your progress.</div>`}</div>
      <div class="grid cols-2" style="margin-top:14px">
        <div class="card"><h3>By mode</h3><div class="list">${modes.filter((m) => s.perMode[m.id]).map((m) => html`<div class="item"><span style="font-size:1.3rem">${m.icon}</span>
          <div class="meta"><b>${m.name}</b><small>${s.perMode[m.id].games} games · best ${fmtNum(s.perMode[m.id].best)}</small></div></div>`)}
          ${Object.keys(s.perMode).length ? '' : html`<div class="empty">No games yet.</div>`}</div></div>
        <div class="card"><h3>History</h3><div class="list" style="max-height:340px;overflow:auto">${hist.slice(0, 30).map((g) => html`<div class="item">
          <div class="meta"><b>${fmtNum(g.score)} pts · tile ${g.maxTile}</b><small>${modes.find((m) => m.id === g.mode)?.name || g.mode} · ${g.moves} moves · ${timeAgo(g.t)}</small></div></div>`)}
          ${hist.length ? '' : html`<div class="empty">Nothing here yet.</div>`}</div></div></div>
      <div id="online-hist"></div>`);
    if (auth.user) {
      try {
        const m = (await getMatchHistory(15)) || [];
        setHTML(root.querySelector('#online-hist'), html`<div class="card" style="margin-top:14px"><h3>⚔️ Online match history</h3><div class="list">${m.length ? m.map((x) => html`<div class="item">
          <span class="chip ${x.result === 'win' ? 'ok' : x.result === 'draw' ? 'warn' : 'bad'}">${(x.result || '?').toUpperCase()}</span>
          <div class="meta"><b>${fmtNum(x.my_score)} – ${fmtNum(x.opp_score)} vs ${x.opp_avatar || ''} ${x.opp_username || 'unknown'}</b><small>${x.size}×${x.size} · ${x.duration_sec}s · ${timeAgo(x.finished_at)}</small></div></div>`) : html`<div class="empty">No matches yet. Try the Arena!</div>`}</div></div>`);
      } catch { /* offline */ }
    }
  },
};
