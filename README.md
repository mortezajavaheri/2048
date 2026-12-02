# 2048 ARENA

Multiplayer 2048 as a **static website** (vanilla JS/HTML/CSS, no build step) backed by **Supabase** (Auth, Postgres, Realtime, RLS).
Two independent modes: **Personal Mode** (no account, offline, `localStorage`) and **Online Arena** (accounts, friends, leaderboards,
versus matches, live spectating, chat).

## Run locally
```powershell
python -m http.server 8080      # any static server works; ES modules need http(s), not file://
# open http://localhost:8080
node --test tests/engine.test.mjs   # 23 engine tests
```

## Structure
```
index.html  web.config  manifest.webmanifest  sw.js
css/        themes · main · game · animations · responsive
js/         app.js router.js config.js
  game/       rng · engine (pure, tested) · board (render) · input · controller
  services/   storage · local (personal stats) · data · sound · supabase · auth · presence · social · scores · matches · notifications
  components/ ui · nav · auth-modal
  screens/    home play arena match watch friends leaderboard profile achievements stats settings
  utils/      dom (escaping html``) · bus · format · fx
data/       game-modes.json · challenges.json (20) · achievements.json
supabase/   schema.sql · functions.sql · policies.sql · seed.sql · migrations/ (combined, repeatable)
tests/      engine.test.mjs        tools/sql-test.mjs (PGlite SQL + RLS tests)
docs/       SECURITY.md
```

## Supabase setup
`js/config.js` holds `SUPABASE_URL` and the **publishable** key only. To use another project: run the four SQL files in order
(or `supabase/migrations/*.sql` once) in the SQL editor, then edit `config.js`. Leave both values empty for Personal-Mode-only.
Accounts are **username + password only** (no email): the app derives a hidden alias email from the username, so in the dashboard set
**Authentication → Providers → Email → Confirm email = OFF** (already done for the configured project). There is no password recovery.

Verify the SQL without a Supabase project: `npm i --no-save @electric-sql/pglite && node tools/sql-test.mjs`.

## Anti-cheat in one paragraph
Ranked games start with a **server-issued seed**; on finish the client sends its move log and the database **replays the whole game**
(`replay_2048`, same Park-Miller RNG as `js/game/rng.js`). Score and tile come from the replay. See `docs/SECURITY.md` for limits.

## IIS deployment (no Node.js on the server)
1. Install IIS with **Static Content**, **HTTP Compression** (static+dynamic) and the **URL Rewrite** module.
2. Copy the site folder (everything except `tests/ tools/ docs/ .git/ supabase/`; `web.config` blocks them and `.sql` anyway) to e.g. `C:\inetpub\arena`.
3. IIS Manager → *Add Website* → physical path above, bind **HTTPS** with a certificate (needed for service workers, clipboard, secure auth cookies).
4. Application pool: *No Managed Code*. Grant `IIS_IUSRS` read access.
5. In `web.config` set the *HTTPS redirect* rule `enabled="true"` and uncomment HSTS once HTTPS works.
6. Add the final site URL to Supabase Auth redirect URLs; check CSP `connect-src` matches your project host (`*.supabase.co` is allowed).
7. Browse to the site; `#/home` routing needs no rewrite rules (a SPA fallback rule is included as a safety net).

## Feature map
Classic · Time Attack 60/120 · 20 Challenges (obstacles, move/time limits, presets) · Big Board 5×5/6×6 · Daily Puzzle (same seed for all, UTC) ·
Versus (identical deterministic spawns, quick match, rooms/codes, invites, ready, countdown, forfeits, rematch, history) ·
Live spectating (solo games + matches) · Friends/requests/block/report/presence · Leaderboards (all-time/weekly/daily × mode × friends, top-10 podium, animated rank changes) ·
Chat + emoji reactions · XP/levels/achievements/daily reward/cosmetic skins & avatars · themes, reduced motion, sound + music (WebAudio), haptics.

Powered by [Ostad](https://mortezajavaheri.github.io/).
