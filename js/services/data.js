// Static JSON configuration (game modes, challenges, achievements).
let cache = null;

async function getJSON(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  return res.json();
}

export async function loadData() {
  if (cache) return cache;
  const [modes, ach, ch] = await Promise.all([
    getJSON('data/game-modes.json'), getJSON('data/achievements.json'), getJSON('data/challenges.json'),
  ]);
  cache = {
    modes: modes.modes, skins: modes.skins, avatars: modes.avatars,
    achievements: ach.achievements, challenges: ch.challenges,
  };
  return cache;
}

export const getData = () => cache;
export const modeById = (id) => cache?.modes.find((m) => m.id === id);
