// Keyboard (arrows / WASD) and touch-swipe input.
const KEYS = {
  ArrowLeft: 'L', ArrowRight: 'R', ArrowUp: 'U', ArrowDown: 'D',
  a: 'L', d: 'R', w: 'U', s: 'D', A: 'L', D: 'R', W: 'U', S: 'D',
};

export function bindInput(area, onDir) {
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.body.classList.contains('modal-open')) return;
    const d = KEYS[e.key];
    if (d) { e.preventDefault(); onDir(d); }
  };

  let sx = 0; let sy = 0; let active = false;
  const down = (e) => { if (e.pointerType === 'mouse' && e.button !== 0) return; active = true; sx = e.clientX; sy = e.clientY; };
  const up = (e) => {
    if (!active) return;
    active = false;
    const dx = e.clientX - sx; const dy = e.clientY - sy;
    const min = Math.max(24, area.clientWidth * 0.06);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < min) return;
    onDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U'));
  };
  const cancel = () => { active = false; };

  window.addEventListener('keydown', onKey);
  area.addEventListener('pointerdown', down);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  return () => {
    window.removeEventListener('keydown', onKey);
    area.removeEventListener('pointerdown', down);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
  };
}
