// Visual effects: confetti, defeat shake, floating emojis.
const reduced = () => document.documentElement.dataset.motion === 'reduce';

let canvas; let ctx; let parts = []; let raf = 0;
function ensureCanvas() {
  canvas = canvas || document.getElementById('fx');
  if (!canvas) return false;
  ctx = ctx || canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== innerWidth * dpr) { canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr; }
  return true;
}

export function confetti(count = 140, origin = { x: 0.5, y: 0.35 }) {
  if (reduced() || !ensureCanvas()) return;
  const dpr = canvas.width / innerWidth;
  const colors = ['#ff5d8f', '#ffd166', '#06d6a0', '#4cc9f0', '#b388ff', '#ff9f1c'];
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 4 + Math.random() * 9;
    parts.push({
      x: origin.x * canvas.width, y: origin.y * canvas.height,
      vx: Math.cos(a) * v * dpr, vy: (Math.sin(a) * v - 5) * dpr,
      s: (4 + Math.random() * 6) * dpr, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      c: colors[i % colors.length], life: 110 + Math.random() * 60,
    });
  }
  if (!raf) raf = requestAnimationFrame(tick);
}

function tick() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  parts = parts.filter((p) => p.life > 0 && p.y < canvas.height + 40);
  for (const p of parts) {
    p.vy += 0.22 * (canvas.width / innerWidth); p.x += p.vx; p.y += p.vy; p.vx *= 0.992; p.r += p.vr; p.life--;
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
    ctx.globalAlpha = Math.min(1, p.life / 40); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.6);
    ctx.restore();
  }
  raf = parts.length ? requestAnimationFrame(tick) : 0;
  if (!raf) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/** Floating emoji reaction that drifts upward inside `layer`. */
export function floatEmoji(layer, emoji, fromLeft = Math.random() * 70 + 10) {
  if (!layer) return;
  const el = document.createElement('span');
  el.className = 'float-emoji';
  el.textContent = emoji;
  el.style.left = `${fromLeft}%`;
  if (reduced()) el.style.animationDuration = '0.01s';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

export function shake(el) {
  if (!el || reduced()) return;
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
}

export function countUp(el, to, ms = 600) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (reduced() || from === to) { el.textContent = new Intl.NumberFormat().format(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / ms);
    el.textContent = new Intl.NumberFormat().format(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
