# 2048 ARENA – Security review

Reviewed against the SQL in `supabase/` and the frontend in `js/`. "Tested" means exercised by `tools/sql-test.mjs`
(95 checks against a real Postgres engine, PGlite, with Supabase-style `auth`/roles stubs) – not by a penetration test.

## Model
* The browser holds only the **public** URL + publishable key (`js/config.js`). No service-role / secret key is in the repo.
* Clients can **read** through RLS and edit 4 cosmetic profile columns. **Every other write** is a `SECURITY DEFINER`
  function that derives the user from `auth.uid()` and validates input. Default Supabase grants are revoked first.

| Area | Control | Tested |
|---|---|---|
| Profiles | column-level UPDATE grant (`username, display_name, avatar, bio`); no XP/level/stat edits; RLS `id = auth.uid()` | ✔ |
| Impersonation | no function accepts a user id for "who am I"; inserts into scores/friendships/notifications denied | ✔ |
| Friend requests | RPC only; no self/duplicate/blocked/over-limit (50 pending); only the recipient can respond | ✔ |
| Presence | separate table, visible only to self + friends; `heartbeat` only attaches session/match ids the caller owns | ✔ |
| Private games | `game_sessions` RLS via `can_view_session` (owner / friends / public); spectators have no write path | ✔ |
| Matches | `can_view_match` (participants, invitee, friend-spectators when allowed); state machine in `advance_match`; one active match per user; row locks; unique partial indexes block duplicate rooms/rematches | ✔ |
| Match chat | read RLS = same audience as match, minus senders I blocked; write only via `send_match_message` (kind allow-lists, 1–200 chars, control chars stripped, 5 msgs / 5 s) | ✔ |
| Score integrity | server replays the **entire move log** with the server-issued seed (`replay_2048`); score/max tile come from the replay, never from the client; session ownership, one submission, time-limit and max-speed (14 moves/s) checks | ✔ |
| Match results | both logs replayed at finish / on timeout; winner computed server-side; forfeits on 30 s inactivity | ✔ |
| Move logs / reports | `match_logs`, `user_reports`: RLS on, no policy, no grant | ✔ |
| XSS | all dynamic text goes through `html```/`esc()` or `textContent`; chat is stored raw and escaped on render; CSP in `web.config` | partly (code review) |
| SQL injection | no dynamic SQL; `search_users` escapes `%` `_` `\` | ✔ |
| Search path | every definer function pins `search_path = public, pg_temp` | review |

## Known limitations (be honest about a browser-only game)
1. **Bots / solvers.** Replay proves the moves were legal for the seed, not that a human made them. A script that plays a legal game
   passes verification. Rate/time caps only bound it. Real fix = out-of-band attestation, CAPTCHA/Turnstile on ranked starts, anomaly review.
2. **Seed is known to the player** (needed to play), so an offline solver can pre-plan a game within the time/speed caps.
3. **Time Attack timing** is bounded by server session start (+20 s grace) and the 14 moves/s cap, not by per-move timestamps.
4. **Challenge mode** (obstacles) is personal-only; it is not submitted or ranked because the server replay does not model obstacles.
5. **Spectator data** (board, score) is visible to anyone allowed by visibility; "public" means any signed-in user.
6. **Presence staleness**: "online" = heartbeat within 75 s; closing a tab is detected by timeout (best-effort `go_offline` on `pagehide`).
7. **Username-only accounts**: email confirmation is disabled by design, so anyone can register; there is no password recovery and nothing proves a person owns a name. **Auth settings** ( password policy, rate limits, CAPTCHA, redirect URLs) are Supabase project settings; review them in the
   dashboard. Client-side validation is UX only.
8. **No account deletion UI** (requires a privileged function/Edge Function). Block/report exist; reports are stored but there is no moderator UI.
9. The CDN script (`@supabase/supabase-js`) is pinned by version but has no SRI hash – self-host it for stricter environments.
10. Credentials shared in chat during development (a Supabase personal access token and a password) should be **rotated**.
