import test from 'node:test';
import assert from 'node:assert/strict';
import { Game2048, OBSTACLE } from '../js/game/engine.js';
import { Rng, dailySeed } from '../js/game/rng.js';

// Build a game from a literal row-major grid, then strip the spawned tile so we can assert pure movement.
function fromGrid(rows, extra = {}) {
  const size = rows.length;
  const preset = [];
  rows.flat().forEach((v, idx) => { if (v > 0) preset.push({ idx, v }); });
  const obstacles = rows.flat().map((v, i) => (v === OBSTACLE ? i : -1)).filter((i) => i >= 0);
  return new Game2048({ size, seed: 7, preset, obstacles, startTiles: 0, ...extra });
}
function moveClean(g, dir) {
  const r = g.move(dir);
  const grid = g.grid.slice();
  if (r.spawn) grid[r.spawn.idx] = 0;
  const rows = [];
  for (let i = 0; i < g.size; i++) rows.push(grid.slice(i * g.size, (i + 1) * g.size));
  return { r, rows };
}
const EMPTY3 = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
const row0 = (r) => [r, ...EMPTY3];

test('slides tiles to the left', () => {
  const g = fromGrid([[0, 2, 0, 4], [0, 0, 0, 0], [0, 0, 0, 0], [8, 0, 0, 0]]);
  const { rows } = moveClean(g, 'L');
  assert.deepEqual(rows[0], [2, 4, 0, 0]);
  assert.deepEqual(rows[3], [8, 0, 0, 0]);
});

test('slides in all four directions', () => {
  const base = [[2, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 4]];
  assert.deepEqual(moveClean(fromGrid(base), 'R').rows[0], [0, 0, 0, 2]);
  assert.deepEqual(moveClean(fromGrid(base), 'D').rows[3], [2, 0, 0, 4]);
  assert.deepEqual(moveClean(fromGrid(base), 'U').rows[0], [2, 0, 0, 4]);
});

test('merges equal neighbours once per move: [2,2,2,2] -> [4,4]', () => {
  const { rows, r } = moveClean(fromGrid(row0([2, 2, 2, 2])), 'L');
  assert.deepEqual(rows[0], [4, 4, 0, 0]);
  assert.equal(r.gained, 8);
  assert.equal(r.merged.length, 2);
});

test('no chain merging', () => {
  assert.deepEqual(moveClean(fromGrid(row0([4, 2, 2, 0])), 'L').rows[0], [4, 4, 0, 0]);
  assert.deepEqual(moveClean(fromGrid(row0([2, 2, 4, 0])), 'L').rows[0], [4, 4, 0, 0]);
});

test('merge priority goes toward the move direction', () => {
  assert.deepEqual(moveClean(fromGrid(row0([2, 2, 2, 0])), 'R').rows[0], [0, 0, 2, 4]);
  assert.deepEqual(moveClean(fromGrid(row0([2, 2, 2, 0])), 'L').rows[0], [4, 2, 0, 0]);
});

test('scoring sums merged tile values and tracks max tile', () => {
  const g = fromGrid(row0([8, 8, 4, 4]));
  const { r } = moveClean(g, 'L');
  assert.equal(r.gained, 16 + 8);
  assert.equal(g.score, 24);
  assert.equal(g.maxTile, 16);
  assert.equal(g.merges, 2);
});

test('invalid move spawns nothing and does not touch the log', () => {
  const g = fromGrid(row0([2, 4, 0, 0]));
  const before = g.grid.slice();
  const r = g.move('L');
  assert.equal(r.moved, false);
  assert.deepEqual(g.grid, before);
  assert.equal(g.moves, '');
  assert.equal(g.spawnCount, 0);
  assert.equal(g.history.length, 0);
});

test('valid move spawns exactly one new tile (2 or 4)', () => {
  const g = new Game2048({ size: 4, seed: 99 });
  const dir = ['L', 'R', 'U', 'D'].find((d) => g.move(d).moved);
  assert.ok(dir);
  const newId = g.nextId - 1;
  const idx = g.ids.indexOf(newId);
  assert.ok(idx >= 0);
  assert.ok([2, 4].includes(g.grid[idx]));
  assert.equal(g.spawnCount, 3);
});

test('game over: full board without equal neighbours', () => {
  const g = fromGrid([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 2]]);
  assert.equal(g.over, true);
  assert.equal(g.canMove(), false);
  assert.equal(g.move('L').moved, false);
});

test('not game over while a merge is available', () => {
  assert.equal(fromGrid([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 4, 4]]).over, false);
});

test('game over is detected right after the spawn that locks the board', () => {
  // One move leaves a single empty cell that the spawn must fill; the result is a dead board or a live one, never inconsistent.
  const g = fromGrid([[2, 4, 2, 4], [4, 2, 4, 2], [2, 4, 2, 4], [4, 2, 0, 2]]);
  assert.equal(g.over, false);
  g.move('R');
  assert.equal(g.over, !g.canMove());
});

test('victory flag at target and play continues afterwards', () => {
  const g = fromGrid(row0([1024, 1024, 0, 0]));
  const r = g.move('L');
  assert.equal(r.justWon, true);
  assert.equal(g.won, true);
  const dir = ['L', 'R', 'U', 'D'].find((d) => g.move(d).moved);
  assert.ok(dir, 'game continues after win');
  assert.equal(g.over, false);
});

test('custom victory target', () => {
  assert.equal(fromGrid(row0([64, 64, 0, 0]), { target: 128 }).move('L').justWon, true);
});

test('undo restores board, score, log and RNG so the future is identical', () => {
  const a = new Game2048({ size: 4, seed: 4242 });
  const b = new Game2048({ size: 4, seed: 4242 });
  for (const d of 'LURDLURDLLUURRDD') { a.move(d); b.move(d); }
  const snap = JSON.stringify([a.grid, a.score, a.moves]);
  const d = ['L', 'R', 'U', 'D'].find((x) => a.move(x).moved);
  assert.ok(d);
  assert.equal(a.undo(), true);
  assert.equal(JSON.stringify([a.grid, a.score, a.moves]), snap);
  a.move(d); b.move(d);
  assert.deepEqual(a.grid, b.grid);
});

test('undo on a fresh game returns false', () => {
  assert.equal(new Game2048({ seed: 1 }).undo(), false);
});

test('same seed + same moves => identical games; different seed differs', () => {
  const run = (seed) => { const g = new Game2048({ size: 4, seed }); for (const d of 'LDRULDRU') g.move(d); return g; };
  assert.deepEqual(run(5).grid, run(5).grid);
  assert.notDeepEqual(run(5).grid, run(6).grid);
});

test('spawn sequence is identical regardless of player moves (versus fairness)', () => {
  const values = (order) => {
    const g = new Game2048({ size: 4, seed: 31337 });
    const vals = [];
    let guard = 0;
    while (vals.length < 20 && guard++ < 500 && !g.over) {
      for (const d of order) { const r = g.move(d); if (r.moved) { vals.push(r.spawn.v); break; } }
    }
    return vals;
  };
  assert.deepEqual(values(['L', 'D', 'R', 'U']), values(['U', 'R', 'D', 'L']));
});

test('replay of a move log reproduces the game', () => {
  const g = new Game2048({ size: 5, seed: 777 });
  for (let i = 0; i < 80 && !g.over; i++) ['L', 'U', 'R', 'D'].some((d) => g.move(d).moved);
  const r = Game2048.replay({ size: 5, seed: 777 }, g.moves);
  assert.deepEqual(r.grid, g.grid);
  assert.equal(r.score, g.score);
});

test('all board sizes play to the end and stay consistent', () => {
  for (const size of [4, 5, 6]) {
    const g = new Game2048({ size, seed: 100 + size });
    assert.equal(g.grid.length, size * size);
    let n = 0;
    while (!g.over && n < 3000) { ['L', 'U', 'R', 'D'].some((d) => g.move(d).moved); n++; }
    assert.ok(g.score > 0);
    assert.ok(g.grid.every((v) => v === 0 || (v & (v - 1)) === 0));
    const ids = g.ids.filter(Boolean);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('obstacles block sliding and merging', () => {
  const g = fromGrid(row0([2, OBSTACLE, 2, 0]));
  assert.deepEqual(moveClean(g, 'L').rows[0], [2, OBSTACLE, 2, 0]);
  const g2 = fromGrid(row0([2, 0, OBSTACLE, 2]));
  assert.deepEqual(moveClean(g2, 'R').rows[0], [0, 2, OBSTACLE, 2]);
});

test('obstacle cells are never spawned on or overwritten', () => {
  const g = new Game2048({ size: 4, seed: 3, obstacles: [5, 6, 9, 10] });
  for (let i = 0; i < 60 && !g.over; i++) ['L', 'U', 'R', 'D'].some((d) => g.move(d).moved);
  for (const i of [5, 6, 9, 10]) assert.equal(g.grid[i], OBSTACLE);
});

test('slides report tile ids for animation', () => {
  const g = fromGrid(row0([2, 0, 0, 2]));
  const r = g.move('L');
  assert.equal(r.merged.length, 1);
  assert.equal(r.merged[0].to, 0);
  assert.equal(r.slides.length, 2);
});

test('Rng is a pure function of its seed; dailySeed is stable per UTC day', () => {
  const a = new Rng(12345), b = new Rng(12345);
  for (let i = 0; i < 10; i++) assert.equal(a.next(), b.next());
  assert.equal(dailySeed(new Date('2026-11-29T01:00:00Z')), dailySeed(new Date('2026-11-29T23:00:00Z')));
  assert.notEqual(dailySeed(new Date('2026-11-29T00:00:00Z')), dailySeed(new Date('2026-11-30T00:00:00Z')));
  const s = dailySeed(new Date('2026-11-29T00:00:00Z'));
  assert.ok(s >= 1 && s <= 2147483646);
});
