// Pure 2048 engine: no DOM, no timers, no storage. Deterministic given (config, move log).
import { Rng } from './rng.js';

export const OBSTACLE = -1;
export const DIRS = ['L', 'R', 'U', 'D'];

export class Game2048 {
  /**
   * @param {object} cfg
   * @param {number} [cfg.size=4]  board edge (4..6)
   * @param {number} [cfg.seed=1]  RNG seed for the tile-spawn sequence
   * @param {number[]} [cfg.obstacles] cell indexes that are blocked
   * @param {{idx:number,v:number}[]} [cfg.preset] pre-placed tiles
   * @param {number} [cfg.target=2048] tile value that counts as victory
   * @param {number} [cfg.startTiles=2] random tiles spawned at start
   */
  constructor(cfg = {}) {
    this.size = cfg.size ?? 4;
    if (this.size < 3 || this.size > 8) throw new RangeError('size out of range');
    this.n = this.size * this.size;
    this.seed = cfg.seed ?? 1;
    this.obstacles = cfg.obstacles ? [...cfg.obstacles] : [];
    this.preset = cfg.preset ? cfg.preset.map((p) => ({ ...p })) : [];
    this.target = cfg.target ?? 2048;
    this.startTiles = cfg.startTiles ?? 2;
    this.rng = new Rng(this.seed);
    this.grid = new Array(this.n).fill(0);
    this.ids = new Array(this.n).fill(0);
    this.nextId = 1;
    this.score = 0;
    this.merges = 0;
    this.moves = ''; // move log, e.g. "LLUR"
    this.maxTile = 0;
    this.won = false;
    this.over = false;
    this.history = [];
    this.spawnCount = 0;
    for (const i of this.obstacles) this.grid[i] = OBSTACLE;
    for (const p of this.preset) {
      this.grid[p.idx] = p.v;
      this.ids[p.idx] = this.nextId++;
    }
    for (let i = 0; i < this.startTiles; i++) this._spawn();
    this._refresh();
  }

  /** Rebuild a game from config + move log (used for resume and server-style verification). */
  static replay(cfg, moves) {
    const g = new Game2048(cfg);
    for (const d of moves) {
      if (!g.move(d).moved) throw new Error('invalid move in log');
    }
    return g;
  }

  get moveCount() { return this.moves.length; }
  get canUndo() { return this.history.length > 0; }

  _emptyCells() {
    const out = [];
    for (let i = 0; i < this.n; i++) if (this.grid[i] === 0) out.push(i);
    return out;
  }

  _spawn() {
    const empties = this._emptyCells();
    if (!empties.length) return null;
    const r1 = this.rng.next();
    const r2 = this.rng.next();
    const idx = empties[r1 % empties.length];
    const v = r2 % 10 === 0 ? 4 : 2;
    this.grid[idx] = v;
    this.ids[idx] = this.nextId++;
    this.spawnCount++;
    return { idx, v, id: this.ids[idx] };
  }

  _refresh() {
    let m = 0;
    for (const v of this.grid) if (v > m) m = v;
    this.maxTile = m;
    this.over = !this.canMove();
  }

  canMove() {
    const { size: s, grid: g } = this;
    for (let i = 0; i < this.n; i++) {
      if (g[i] === 0) return true;
      if (g[i] === OBSTACLE) continue;
      const x = i % s;
      if (x < s - 1 && g[i] === g[i + 1]) return true;
      if (i + s < this.n && g[i] === g[i + s]) return true;
    }
    return false;
  }

  _lines(dir) {
    const s = this.size;
    const lines = [];
    for (let k = 0; k < s; k++) {
      const line = [];
      for (let j = 0; j < s; j++) {
        line.push(dir === 'L' ? k * s + j : dir === 'R' ? k * s + (s - 1 - j) : dir === 'U' ? j * s + k : (s - 1 - j) * s + k);
      }
      lines.push(line);
    }
    return lines;
  }

  _snapshot() {
    return {
      grid: this.grid.slice(), ids: this.ids.slice(), score: this.score, merges: this.merges, moves: this.moves,
      won: this.won, rng: this.rng.state, nextId: this.nextId, spawnCount: this.spawnCount,
    };
  }

  /**
   * Apply a move. Returns { moved, gained, slides, merged, spawn, justWon }.
   * Invalid moves (no tile moves/merges) change nothing and spawn nothing.
   */
  move(dir) {
    if (!DIRS.includes(dir)) throw new TypeError('bad direction ' + dir);
    if (this.over) return { moved: false, gained: 0, slides: [], merged: [], spawn: null, justWon: false };
    const newGrid = this.grid.slice();
    const newIds = this.ids.slice();
    const slides = [];
    const merged = [];
    let gained = 0;
    let idCounter = this.nextId;

    const processSegment = (seg) => {
      const out = [];
      for (const idx of seg) {
        const v = this.grid[idx];
        if (!v) continue;
        const last = out[out.length - 1];
        if (last && !last.merged && last.v === v) {
          last.v = v * 2; last.merged = true; last.srcs.push({ id: this.ids[idx], from: idx });
        } else out.push({ v, merged: false, srcs: [{ id: this.ids[idx], from: idx }] });
      }
      seg.forEach((idx, j) => {
        const o = out[j];
        if (!o) { newGrid[idx] = 0; newIds[idx] = 0; return; }
        newGrid[idx] = o.v;
        if (o.merged) {
          const id = idCounter++;
          newIds[idx] = id;
          gained += o.v;
          merged.push({ to: idx, id, v: o.v, from: o.srcs.map((s) => s.id) });
        } else newIds[idx] = o.srcs[0].id;
        for (const s of o.srcs) slides.push({ id: s.id, from: s.from, to: idx });
      });
    };

    for (const line of this._lines(dir)) {
      let seg = [];
      for (const idx of line) {
        if (this.grid[idx] === OBSTACLE) { if (seg.length) processSegment(seg); seg = []; } else seg.push(idx);
      }
      if (seg.length) processSegment(seg);
    }

    let moved = false;
    for (let i = 0; i < this.n; i++) if (newIds[i] !== this.ids[i] || newGrid[i] !== this.grid[i]) { moved = true; break; }
    if (!moved) return { moved: false, gained: 0, slides: [], merged: [], spawn: null, justWon: false };

    this.history.push(this._snapshot());
    if (this.history.length > 200) this.history.shift();
    this.grid = newGrid;
    this.ids = newIds;
    this.nextId = idCounter;
    this.score += gained;
    this.merges += merged.length;
    this.moves += dir;
    const spawn = this._spawn();
    this._refresh();
    let justWon = false;
    if (!this.won && this.maxTile >= this.target) { this.won = true; justWon = true; }
    return { moved: true, gained, slides, merged, spawn, justWon };
  }

  undo() {
    const s = this.history.pop();
    if (!s) return false;
    this.grid = s.grid; this.ids = s.ids; this.score = s.score; this.merges = s.merges; this.moves = s.moves;
    this.won = s.won; this.rng.state = s.rng; this.nextId = s.nextId; this.spawnCount = s.spawnCount;
    this._refresh();
    return true;
  }

  /** Plain JSON-safe state for storage / realtime. */
  toState() {
    return { size: this.size, grid: this.grid.slice(), score: this.score, maxTile: this.maxTile, moves: this.moves.length };
  }
}
