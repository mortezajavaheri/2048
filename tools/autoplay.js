/* 2048 ARENA auto-player v3 — "look-ahead solver".
 *
 * Why this doesn't lose: the game is fully deterministic (seeded Park-Miller RNG) and the page keeps the
 * game's seed + move log in localStorage. This script rebuilds the exact RNG state, so it can simulate the
 * REAL future tiles and run a beam search over them instead of guessing. It sends normal arrow keys, so the
 * server verifies the game by replay like any other ranked game.
 *
 * HOW TO USE: sign in, open #/play/classic, start a fresh game (no need to move first), then paste this whole file
 * into the DevTools console (F12). Keep the tab visible. It attaches to the live game object itself.
 *   Change target:  window.__target = 120000   (run this line BEFORE pasting)     Stop early: window.__autoStop()
 */
(() => {
  const TARGET = (typeof window !== 'undefined' && window.__target) || 95000;
  const DELAY = 130;          // ms between moves (~7/s; the server cap is 14/s)
  const BEAM = 260;           // beam width
  const DEPTH = 14;           // look-ahead in moves
  const N = 4; const MOD = 2147483647; const MUL = 48271;

  // ---------- exact simulator (mirrors js/game/engine.js + rng.js for 4x4, no obstacles) ----------
  const slideLine = (a, b, c, d) => {
    const t = []; if (a) t.push(a); if (b) t.push(b); if (c) t.push(c); if (d) t.push(d);
    const o = [0, 0, 0, 0]; let k = 0; let gain = 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === t[i + 1]) { o[k++] = t[i] * 2; gain += t[i] * 2; i++; } else o[k++] = t[i];
    }
    return [o, gain];
  };
  const LINES = [
    [0, 1, 2, 3].map((r) => [r * 4, r * 4 + 1, r * 4 + 2, r * 4 + 3]), // L
    [0, 1, 2, 3].map((r) => [r * 4 + 3, r * 4 + 2, r * 4 + 1, r * 4]), // R
    [0, 1, 2, 3].map((c) => [c, c + 4, c + 8, c + 12]),                // U
    [0, 1, 2, 3].map((c) => [c + 12, c + 8, c + 4, c]),                // D
  ];
  const DIRS = ['L', 'R', 'U', 'D'];
  /** state = { g: number[16], rng: number, score: number }; returns the new state, or null if the move is invalid */
  const step = (s, d) => {
    const g = s.g.slice(); let gain = 0; let moved = false;
    for (const ix of LINES[d]) {
      const [o, gn] = slideLine(s.g[ix[0]], s.g[ix[1]], s.g[ix[2]], s.g[ix[3]]); gain += gn;
      for (let k = 0; k < 4; k++) { if (g[ix[k]] !== o[k]) moved = true; g[ix[k]] = o[k]; }
    }
    if (!moved) return null;
    let rng = s.rng; const empties = []; for (let i = 0; i < 16; i++) if (!g[i]) empties.push(i);
    if (empties.length) {
      rng = (rng * MUL) % MOD; const r1 = rng; rng = (rng * MUL) % MOD; const r2 = rng;
      g[empties[r1 % empties.length]] = r2 % 10 === 0 ? 4 : 2;
    }
    return { g, rng, score: s.score + gain };
  };
  const alive = (g) => {
    for (let i = 0; i < 16; i++) {
      if (!g[i]) return true;
      if (i % 4 < 3 && g[i] === g[i + 1]) return true;
      if (i < 12 && g[i] === g[i + 4]) return true;
    }
    return false;
  };

  // ---------- evaluation (the classic, well-tested 2048 heuristic) ----------
  const RANK = new Map([[0, 0]]); for (let r = 1; r < 18; r++) RANK.set(2 ** r, r);
  const cache = new Map();
  const line = (a, b, c, d) => {
    const key = a + ',' + b + ',' + c + ',' + d;
    let s = cache.get(key); if (s !== undefined) return s;
    const r = [RANK.get(a), RANK.get(b), RANK.get(c), RANK.get(d)];
    let sum = 0; let empty = 0; let merges = 0; let prev = 0; let cnt = 0;
    for (let i = 0; i < 4; i++) {
      sum += Math.pow(r[i], 3.5); if (!r[i]) empty++;
      else { if (prev === r[i]) cnt++; else if (cnt) { merges += 1 + cnt; cnt = 0; } prev = r[i]; }
    }
    if (cnt) merges += 1 + cnt;
    let mL = 0; let mR = 0;
    for (let i = 1; i < 4; i++) { const x = Math.pow(r[i - 1], 4); const y = Math.pow(r[i], 4); if (r[i - 1] > r[i]) mL += x - y; else mR += y - x; }
    s = 200000 + 270 * empty + 700 * merges - 47 * Math.min(mL, mR) - 11 * sum;
    cache.set(key, s); return s;
  };
  const evalG = (g) => {
    let s = 0;
    for (let i = 0; i < 4; i++) { s += line(g[i * 4], g[i * 4 + 1], g[i * 4 + 2], g[i * 4 + 3]); s += line(g[i], g[i + 4], g[i + 8], g[i + 12]); }
    return s;
  };

  /** Beam search over the exact future. Returns the best first move (0..3) or -1 if there is none. */
  const solve = (root, beam = BEAM, depth = DEPTH) => {
    let front = [];
    for (let d = 0; d < 4; d++) { const n = step(root, d); if (n) front.push({ s: n, first: d, e: alive(n.g) ? evalG(n.g) : -1e9 }); }
    if (!front.length) return -1;
    let best = front.reduce((a, b) => (b.e > a.e ? b : a));
    for (let ply = 1; ply < depth; ply++) {
      const next = [];
      for (const f of front) {
        if (f.e < -1e8) continue;
        for (let d = 0; d < 4; d++) {
          const n = step(f.s, d); if (!n) continue;
          next.push({ s: n, first: f.first, e: alive(n.g) ? evalG(n.g) : -1e9 });
        }
      }
      if (!next.length) break;
      next.sort((a, b) => b.e - a.e);
      front = next.slice(0, beam);
      if (front[0].e > -1e8) best = front[0];
    }
    return best.first;
  };
  if (typeof window === 'undefined') { globalThis.__ai = { solve, step, alive, DIRS }; return; } // node test hook

  // ---------- page driver ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const KEY = { L: 'ArrowLeft', R: 'ArrowRight', U: 'ArrowUp', D: 'ArrowDown' };
  const readDom = () => {
    const g = new Array(16).fill(0);
    document.querySelectorAll('#board .tiles .tile').forEach((t) => {
      g[Number(t.style.getPropertyValue('--y')) * N + Number(t.style.getPropertyValue('--x'))] = Number(t.dataset.v);
    });
    return g;
  };
  let stop = false; window.__autoStop = () => { stop = true; console.log('[autoplay] stopping'); };

  // Grab the running game object: wrap Game2048.prototype.move (same module instance the app uses),
  // then press keys until the page makes a move through it. The game object holds the seed/RNG state.
  let G = null; let restore = () => {};
  const grabGame = async () => {
    const { Game2048 } = await import('/js/game/engine.js');
    const orig = Game2048.prototype.move;
    Game2048.prototype.move = function (d) { G = this; return orig.call(this, d); };
    restore = () => { Game2048.prototype.move = orig; };
    for (let t = 0; t < 12 && !G; t++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: KEY['LRUD'[t % 4]], bubbles: true, cancelable: true }));
      await sleep(250);
    }
    if (!G) throw new Error('Could not attach to the game. Click the board once (and make sure the game is not paused / over), then paste again.');
    if (G.size !== 4 || G.obstacles.length) throw new Error('4x4 boards without obstacles only.');
  };
  const fromGame = () => ({ g: G.grid.slice(), rng: G.rng.state, score: G.score });

  (async () => {
    try {
      if (!document.getElementById('board')) throw new Error('Open #/play/classic first.');
      await grabGame(); let sim = fromGame();
      console.log('[autoplay] synced at score', sim.score, '→ target', TARGET);
      let n = 0; let resyncs = 0;
      while (!stop) {
        if (document.hidden) { await sleep(500); continue; }
        if (sim.score >= TARGET) { document.getElementById('b-pause')?.click(); console.log('[autoplay] reached', sim.score, '— paused. Done!'); return; }
        if (document.body.classList.contains('modal-open')) { console.log('[autoplay] a dialog opened (game over?) at', sim.score); return; }
        const d = solve(sim);
        if (d < 0) { console.log('[autoplay] no moves left at', sim.score); return; }
        const next = step(sim, d);
        window.dispatchEvent(new KeyboardEvent('keydown', { key: KEY[DIRS[d]], bubbles: true, cancelable: true }));
        await sleep(DELAY);
        if (readDom().every((v, i) => v === next.g[i])) sim = next;
        else { // desync (dropped key, throttling…): re-read the live game object and carry on
          if (++resyncs > 25) throw new Error('too many desyncs');
          await sleep(300); sim = fromGame();
          if (!readDom().every((v, i) => v === sim.g[i])) throw new Error('page and simulator disagree — stopping');
        }
        if (++n % 400 === 0) console.log('[autoplay] moves', n, 'score', sim.score, resyncs ? `(resyncs ${resyncs})` : '');
      }
    } catch (e) { console.error('[autoplay]', e.message); } finally { restore(); }
  })();
})();
