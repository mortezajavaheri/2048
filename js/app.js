// 2048 ARENA bootstrap.
import { applySettings } from './services/storage.js';
import { loadData } from './services/data.js';
import { initAuth } from './services/auth.js';
import './services/sound.js';
import './services/presence.js';
import './services/notifications.js';
import { initNav } from './components/nav.js';
import { startRouter, go } from './router.js';
import { toast, unlockToast } from './components/ui.js';
import { bus } from './utils/bus.js';

applySettings();
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', applySettings);

async function boot() {
  const view = document.getElementById('view');
  try {
    await loadData();
  } catch (e) {
    view.innerHTML = '<div class="empty"><div class="big">📡</div><p>Could not load game data. Reload the page.</p></div>';
    console.error(e);
    return;
  }
  initNav();
  bus.on('achievements', (list) => list.forEach(unlockToast));
  bus.on('note-new', (n) => {
    if (n.type === 'match_invite' || n.type === 'rematch') {
      toast(`${n.title}: ${n.body}`, { icon: '⚔️', ms: 12000, action: { label: 'Open', fn: () => go('arena') } });
    } else if (n.type !== 'achievement') toast(`${n.title} — ${n.body}`, { icon: '🔔' });
  });
  // Restore the session BEFORE the first screen renders (otherwise signed-in users briefly see signed-out views).
  // Capped at 4s so a slow/blocked network never blocks Personal Mode.
  await Promise.race([initAuth().catch((e) => console.warn('[auth]', e)), new Promise((r) => setTimeout(r, 4000))]);
  startRouter(view);
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
boot();
