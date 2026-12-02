// Deterministic Park-Miller RNG. MUST stay identical to the SQL replay in
// supabase/functions.sql (_g2048_spawn / replay_2048).
const MOD = 2147483647;
const MUL = 48271;

export class Rng {
  constructor(seed = 1) {
    this.state = (((Math.floor(seed) % MOD) + MOD) % MOD) || 1;
    for (let i = 0; i < 3; i++) this.next(); // burn-in, mirrors SQL
  }
  next() {
    this.state = (this.state * MUL) % MOD;
    return this.state;
  }
}

/** Day number since epoch -> seed. Mirrors SQL daily_seed(). */
export function dailySeed(date = new Date()) {
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
  return ((day * 2654435761) % 2147483646) + 1;
}

export function dailyKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function randomSeed() {
  const a = new Uint32Array(1);
  (globalThis.crypto || { getRandomValues: (x) => { x[0] = Math.random() * 4294967296; return x; } }).getRandomValues(a);
  return 1 + (a[0] % 2147483000);
}
