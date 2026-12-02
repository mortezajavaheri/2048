// Glue between the pure engine, the board view, input and timers. Emits events; owns no HUD.
import { Game2048 } from './engine.js';
import { BoardView } from './board.js';
import { bindInput } from './input.js';

export class GameController {
  /**
   * @param {object} o
   * @param {HTMLElement} o.boardEl
   * @param {HTMLElement} o.inputEl  area that receives swipes
   * @param {object} o.config  engine config {size, seed, obstacles, preset, target}
   * @param {object} [o.rules] {timeLimit (s), maxMoves, goal:{type,value}, allowUndo, endOnWin}
   * @param {string} [o.moves] move log to resume from
   * @param {number} [o.elapsedMs]
   */
  constructor({ boardEl, inputEl, config, rules = {}, moves = '', elapsedMs = 0 }) {
    this.config = config;
    this.rules = { allowUndo: true, ...rules };
    this.handlers = {};
    this.game = moves ? Game2048.replay(config, moves) : new Game2048(config);
    this.view = new BoardView(boardEl, this.game.size, this.game.obstacles);
    this.view.renderFull(this.game);
    this.elapsed = elapsedMs;
    this.paused = false;
    this.ended = false;
    this.started = elapsedMs > 0 || moves.length > 0;
    this.running = !this.rules.timeLimit && this.started;
    this.lastTick = performance.now();
    this.unbind = bindInput(inputEl, (d) => this.move(d));
    this.timer = setInterval(() => this._tick(), 200);
    this._onVis = () => { if (document.hidden && !this.ended && !this.rules.noPause) this.pause(true); };
    document.addEventListener('visibilitychange', this._onVis);
    if (this.game.over && !this.ended) queueMicrotask(() => this._finish('game-over'));
  }

  on(evt, fn) { (this.handlers[evt] ||= []).push(fn); return this; }
  emit(evt, data) { (this.handlers[evt] || []).forEach((fn) => fn(data)); }

  get remainingMs() {
    return this.rules.timeLimit ? Math.max(0, this.rules.timeLimit * 1000 - this.elapsed) : null;
  }
  get movesLeft() {
    return this.rules.maxMoves ? Math.max(0, this.rules.maxMoves - this.game.moves.length) : null;
  }

  _tick() {
    const now = performance.now();
    const dt = now - this.lastTick;
    this.lastTick = now;
    if (this.ended || this.paused || !this.running) return;
    this.elapsed += dt;
    this.emit('tick', { elapsed: this.elapsed, remaining: this.remainingMs });
    if (this.rules.timeLimit && this.elapsed >= this.rules.timeLimit * 1000) this._finish('time-up');
  }

  /** Time-limited modes start the clock explicitly; others start on the first move. */
  startClock() { this.running = true; this.started = true; this.lastTick = performance.now(); }

  move(dir) {
    if (this.ended || this.paused) return null;
    if (this.rules.timeLimit && !this.running) return null;
    if (!this.running) { this.running = true; this.started = true; this.lastTick = performance.now(); }
    const res = this.game.move(dir);
    if (!res.moved) { this.emit('invalid', { dir }); return res; }
    this.view.applyMove(this.game, res);
    this.emit('move', { res, game: this.game, dir });
    if (res.justWon) this.emit('win', { game: this.game });
    this._checkEnd(res);
    return res;
  }

  _checkEnd() {
    const { goal, maxMoves } = this.rules;
    const g = this.game;
    if (goal) {
      const hit = goal.type === 'tile' ? g.maxTile >= goal.value : g.score >= goal.value;
      if (hit) return this._finish('goal');
    }
    if (maxMoves && g.moves.length >= maxMoves) return this._finish('out-of-moves');
    if (g.over) return this._finish('game-over');
    if (this.rules.endOnWin && g.won) return this._finish('won');
    return undefined;
  }

  undo() {
    if (this.ended || this.paused || !this.rules.allowUndo || !this.game.canUndo) return false;
    this.game.undo();
    this.view.renderFull(this.game);
    this.emit('undo', { game: this.game });
    return true;
  }

  pause(auto = false) {
    if (this.ended || this.paused) return;
    this.paused = true;
    this.emit('pause', { auto });
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.lastTick = performance.now();
    this.emit('resume', {});
  }

  /** User-initiated finish (e.g. "Finish & submit"). */
  finish() { this._finish('finished'); }

  _finish(reason) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.timer);
    const g = this.game;
    this.emit('end', {
      reason, score: g.score, maxTile: g.maxTile, moves: g.moves.length, merges: g.merges, log: g.moves,
      durationMs: Math.round(this.elapsed), won: g.won, size: g.size,
    });
  }

  serialize() {
    return { config: this.config, rules: this.rules, moves: this.game.moves, elapsedMs: Math.round(this.elapsed) };
  }

  destroy() {
    this.ended = true;
    clearInterval(this.timer);
    this.unbind?.();
    document.removeEventListener('visibilitychange', this._onVis);
  }
}
