// ---------------------------------------------------------------------------
// 2048 ARENA configuration.
//
// Only PUBLIC values belong here. The anon / publishable key is designed to be
// shipped to browsers; data protection is enforced by Row Level Security.
// NEVER put a service_role key (or any secret) in this file.
//
// Leave both values empty to run in Personal Mode only (no online features).
// ---------------------------------------------------------------------------
export const CONFIG = {
  SUPABASE_URL: 'https://tkeowrdekkujwbxpijqh.supabase.co', // e.g. 'https://abcdxyz.supabase.co'
  SUPABASE_ANON_KEY: 'sb_publishable_Xjc9jThuToHmkZ76A1XZcw_DIDzng16', // e.g. 'eyJhbGciOi...' (anon) or 'sb_publishable_...'
  SUPABASE_JS_CDN: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js',

  APP_NAME: '2048 ARENA',
  OWNER_URL: 'https://mortezajavaheri.github.io/',
  VERSION: '1.0.0',

  // Tunables
  HEARTBEAT_MS: 25000,
  SESSION_PUSH_MS: 250, // spectator board updates are throttled to this
  MATCH_PUSH_MS: 400,
};

export const isOnlineConfigured = () =>
  /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(CONFIG.SUPABASE_URL) && CONFIG.SUPABASE_ANON_KEY.length > 20;
