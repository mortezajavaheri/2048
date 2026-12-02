// Hash router with lazy-loaded screens. Hash routing needs no server rewrite rules (works on any static host).
import { bus } from './utils/bus.js';

const SCREENS = {
  home: () => import('./screens/home.js'),
  play: () => import('./screens/play.js'),
  arena: () => import('./screens/arena.js'),
  friends: () => import('./screens/friends.js'),
  leaderboard: () => import('./screens/leaderboard.js'),
  profile: () => import('./screens/profile.js'),
  achievements: () => import('./screens/achievements.js'),
  stats: () => import('./screens/stats.js'),
  settings: () => import('./screens/settings.js'),
  watch: () => import('./screens/watch.js'),
};

export function parseHash(hash = location.hash) {
  const raw = hash.replace(/^#\/?/, '');
  const [path, qs = ''] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'home', params: parts.slice(1), query: new URLSearchParams(qs) };
}

export const go = (path) => { location.hash = '#/' + path.replace(/^\/+/, ''); };

let cleanup = null;
let token = 0;

export function startRouter(outlet) {
  const render = async () => {
    const my = ++token;
    const route = parseHash();
    const loader = SCREENS[route.name];
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    outlet.replaceChildren();
    if (!loader) { outlet.innerHTML = '<div class="empty"><div class="big">🧭</div><p>Page not found.</p><a class="btn btn-primary" href="#/home">Go home</a></div>'; return; }
    outlet.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
    try {
      const mod = await loader();
      if (my !== token) return;
      outlet.replaceChildren();
      const el = document.createElement('div'); // fresh container per screen => listeners die with it
      el.className = 'screen-enter';
      outlet.appendChild(el);
      const fn = (await mod.default.mount(el, route)) || null;
      if (my !== token) { try { fn?.(); } catch { /* superseded */ } return; }
      cleanup = fn;
      bus.emit('route', route);
      window.scrollTo(0, 0);
    } catch (e) {
      console.error('[router]', e);
      if (my === token) outlet.innerHTML = '<div class="empty"><div class="big">😵</div><p>Something went wrong loading this page.</p><a class="btn btn-primary" href="#/home">Go home</a></div>';
    }
  };
  window.addEventListener('hashchange', render);
  render();
}
