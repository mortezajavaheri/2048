// Synthesised sound effects + generative background music (WebAudio; no asset files, works offline).
import { settings } from './storage.js';
import { bus } from '../utils/bus.js';

let ac = null; let master = null; let sfxGain = null; let musicGain = null;
let musicTimer = null; let step = 0;

function ctx() {
  if (ac) return ac;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ac = new AC();
  master = ac.createGain(); master.connect(ac.destination);
  sfxGain = ac.createGain(); sfxGain.connect(master);
  musicGain = ac.createGain(); musicGain.connect(master);
  applyVolumes();
  return ac;
}

function applyVolumes() {
  const s = settings.get();
  if (sfxGain) sfxGain.gain.value = s.sfx ? s.sfxVolume : 0;
  if (musicGain) musicGain.gain.value = s.music ? s.musicVolume * 0.4 : 0;
}

function tone({ f = 440, t = 0.12, type = 'sine', v = 0.25, slide = 0, delay = 0, dest = null }) {
  const a = ctx(); if (!a || !settings.get().sfx && !dest) return;
  if (a.state === 'suspended') a.resume();
  const o = a.createOscillator(); const g = a.createGain();
  const t0 = a.currentTime + delay;
  o.type = type; o.frequency.setValueAtTime(f, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, f + slide), t0 + t);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(v, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + t);
  o.connect(g); g.connect(dest || sfxGain);
  o.start(t0); o.stop(t0 + t + 0.03);
}

const notes = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99, 880];

export const sound = {
  unlock() { const a = ctx(); if (a?.state === 'suspended') a.resume(); },
  move() { tone({ f: 180, t: 0.06, type: 'triangle', v: 0.12, slide: -60 }); },
  merge(value = 4) {
    const i = Math.min(notes.length - 1, Math.max(0, Math.log2(value) - 2));
    tone({ f: notes[i], t: 0.18, type: 'sine', v: 0.28 });
    tone({ f: notes[i] * 2, t: 0.12, type: 'triangle', v: 0.08, delay: 0.02 });
  },
  click() { tone({ f: 520, t: 0.05, type: 'square', v: 0.06 }); },
  error() { tone({ f: 140, t: 0.15, type: 'sawtooth', v: 0.12, slide: -40 }); },
  tick() { tone({ f: 880, t: 0.06, type: 'square', v: 0.07 }); },
  go() { tone({ f: 660, t: 0.25, type: 'square', v: 0.12 }); tone({ f: 990, t: 0.3, type: 'triangle', v: 0.12, delay: 0.1 }); },
  emoji() { tone({ f: 700, t: 0.08, type: 'sine', v: 0.15, slide: 300 }); },
  win() { [0, 2, 4, 5, 7].forEach((n, i) => tone({ f: notes[n], t: 0.28, type: 'triangle', v: 0.22, delay: i * 0.1 })); },
  lose() { [4, 3, 2, 0].forEach((n, i) => tone({ f: notes[n] / 2, t: 0.3, type: 'sawtooth', v: 0.12, delay: i * 0.14 })); },
  achievement() { [3, 5, 7, 9].forEach((n, i) => tone({ f: notes[n], t: 0.35, type: 'sine', v: 0.25, delay: i * 0.08 })); },
  haptic(ms = 12) { if (settings.get().haptics && navigator.vibrate) { try { navigator.vibrate(ms); } catch { /* unsupported */ } } },

  startMusic() {
    const a = ctx(); if (!a || musicTimer) return;
    if (a.state === 'suspended') a.resume();
    const prog = [[0, 2, 4], [5, 7, 9].map((n) => n - 2), [3, 5, 7].map((n) => n - 1), [4, 6, 8].map((n) => n - 3)];
    const tick = () => {
      if (!settings.get().music) return;
      const chord = prog[Math.floor(step / 8) % prog.length];
      const n = chord[step % 3];
      const f = notes[Math.max(0, n)] / 2;
      tone({ f, t: 0.5, type: 'sine', v: 0.18, dest: musicGain });
      if (step % 4 === 0) tone({ f: f / 2, t: 1.1, type: 'triangle', v: 0.14, dest: musicGain });
      step++;
    };
    musicTimer = setInterval(tick, 420);
  },
  stopMusic() { clearInterval(musicTimer); musicTimer = null; },
};

bus.on('settings', (s) => {
  applyVolumes();
  if (s.music) sound.startMusic(); else sound.stopMusic();
});

// Browsers require a gesture before audio can start.
const unlock = () => {
  sound.unlock();
  if (settings.get().music) sound.startMusic();
  window.removeEventListener('pointerdown', unlock);
  window.removeEventListener('keydown', unlock);
};
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
