// Board rendering. Tiles are absolutely positioned and moved with CSS transforms (GPU friendly).
import { OBSTACLE } from './engine.js';

export const SLIDE_MS = 110;
const reduced = () => document.documentElement.dataset.motion === 'reduce';

function buildShell(root, size, obstacles = []) {
  root.classList.add('board');
  root.style.setProperty('--n', size);
  root.replaceChildren();
  const grid = document.createElement('div');
  grid.className = 'board-grid';
  for (let i = 0; i < size * size; i++) {
    const c = document.createElement('div');
    c.className = 'board-cell' + (obstacles.includes(i) ? ' obstacle' : '');
    grid.appendChild(c);
  }
  const layer = document.createElement('div');
  layer.className = 'tiles';
  root.append(grid, layer);
  return layer;
}

function tileEl(v, idx, size) {
  const el = document.createElement('div');
  el.className = 'tile';
  el.dataset.v = v;
  el.dataset.d = String(String(v).length);
  el.style.setProperty('--x', idx % size);
  el.style.setProperty('--y', Math.floor(idx / size));
  const inner = document.createElement('div');
  inner.className = 'tile-inner';
  inner.textContent = v;
  el.appendChild(inner);
  return el;
}

/** Animated board for the player's own game. */
export class BoardView {
  constructor(root, size = 4, obstacles = []) {
    this.root = root;
    this.reset(size, obstacles);
  }

  reset(size, obstacles = []) {
    this.size = size;
    this.layer = buildShell(this.root, size, obstacles);
    this.tiles = new Map();
    this.finalize = null;
    clearTimeout(this.timer);
  }

  renderFull(game) {
    this.flush();
    this.layer.replaceChildren();
    this.tiles.clear();
    game.grid.forEach((v, idx) => {
      if (v > 0) { const el = tileEl(v, idx, this.size); this.tiles.set(game.ids[idx], el); this.layer.appendChild(el); }
    });
  }

  flush() {
    if (this.finalize) { clearTimeout(this.timer); const f = this.finalize; this.finalize = null; f(); }
  }

  applyMove(game, res) {
    this.flush();
    const size = this.size;
    for (const s of res.slides) {
      const el = this.tiles.get(s.id);
      if (el) { el.style.setProperty('--x', s.to % size); el.style.setProperty('--y', Math.floor(s.to / size)); }
    }
    const done = () => {
      for (const m of res.merged) {
        for (const id of m.from) { this.tiles.get(id)?.remove(); this.tiles.delete(id); }
        const el = tileEl(m.v, m.to, size);
        el.classList.add('merged');
        this.tiles.set(m.id, el);
        this.layer.appendChild(el);
      }
      if (res.spawn) {
        const el = tileEl(res.spawn.v, res.spawn.idx, size);
        el.classList.add('spawned');
        this.tiles.set(res.spawn.id, el);
        this.layer.appendChild(el);
      }
    };
    if (reduced()) done();
    else { this.finalize = done; this.timer = setTimeout(() => this.flush(), SLIDE_MS); }
  }
}

/** Lightweight board driven by plain number arrays (spectators, opponent mini-board). */
export class StaticBoard {
  constructor(root, size = 4) { this.root = root; this.reset(size); }

  reset(size) {
    this.size = size;
    const layer = buildShell(this.root, size);
    this.cells = [];
    this.prev = new Array(size * size).fill(0);
    for (let i = 0; i < size * size; i++) {
      const el = tileEl(2, i, size);
      el.classList.add('empty');
      layer.appendChild(el);
      this.cells.push(el);
    }
  }

  update(values) {
    if (!Array.isArray(values) || values.length !== this.size * this.size) return;
    values.forEach((v, i) => {
      const old = this.prev[i];
      if (v === old) return;
      const el = this.cells[i];
      const inner = el.firstChild;
      if (v > 0 && v !== OBSTACLE) {
        el.classList.remove('empty');
        el.dataset.v = v; el.dataset.d = String(String(v).length);
        inner.textContent = v;
        inner.classList.remove('pop', 'bump'); void inner.offsetWidth;
        if (!reduced()) inner.classList.add(old === 0 ? 'pop' : 'bump');
      } else el.classList.add('empty');
      this.prev[i] = v;
    });
  }
}
