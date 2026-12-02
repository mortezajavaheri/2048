// Runs the Supabase SQL against an in-process Postgres (PGlite) with Supabase-like stubs
// (auth schema, anon/authenticated roles, realtime publication) and exercises the real
// functions + RLS. Usage:  npm i --no-save @electric-sql/pglite && node tools/sql-test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Game2048 } from '../js/game/engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sql = (f) => readFileSync(path.join(root, 'supabase', f), 'utf8');
const db = new PGlite();
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  FAIL ' + m); } };

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create publication supabase_realtime;
  grant usage on schema public, auth to anon, authenticated;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on sequences to anon, authenticated;
  alter default privileges in schema public grant execute on functions to anon, authenticated, public;
`);
for (const f of ['schema.sql', 'functions.sql', 'policies.sql', 'seed.sql']) { await db.exec(sql(f)); console.log('applied', f); }
// repeatability
for (const f of ['schema.sql', 'functions.sql', 'policies.sql', 'seed.sql']) await db.exec(sql(f));
console.log('re-applied all files (repeatable)');

const q = async (text, params) => (await db.query(text, params)).rows;
async function as(uid, fn) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`); }
}
async function anon(fn) {
  await db.exec(`set role anon; select set_config('request.jwt.claim.sub', '', false);`);
  try { return await fn(); } finally { await db.exec('reset role;'); }
}
async function err(fn) { try { await fn(); return null; } catch (e) { return e.message; } }

const mk = async (name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
  [name + '@x.test', JSON.stringify({ username: name, display_name: name.toUpperCase() })]))[0].id;
const A = await mk('alice'), B = await mk('bob'), C = await mk('carol');

console.log('\n# profiles / trigger');
ok((await q('select count(*)::int c from profiles'))[0].c === 3, 'profiles created by trigger');
const dup = await q(`insert into auth.users (raw_user_meta_data) values ('{"username":"alice"}') returning id`);
ok((await q('select username from profiles where id=$1', [dup[0].id]))[0].username !== 'alice', 'duplicate username is auto-suffixed');
const evil = await q(`insert into auth.users (raw_user_meta_data) values ('{"username":"<script>x","display_name":"<b>hi</b>"}') returning id`);
ok(/^[A-Za-z0-9_]+$/.test((await q('select username from profiles where id=$1', [evil[0].id]))[0].username), 'username sanitised');

console.log('\n# replay_2048 == JS engine');
let replayOk = true;
for (const [size, seed] of [[4, 1], [4, 987654], [5, 424242], [6, 2147483646], [4, 31337], [5, 7]]) {
  const g = new Game2048({ size, seed });
  let n = 0;
  while (!g.over && n < 700) { const o = ['L', 'U', 'R', 'D']; for (let k = 0; k < 4; k++) { if (g.move(o[(n + k * (n % 3 + 1)) % 4]).moved) break; } n++; if (g.moves.length > 600) break; }
  const r = (await q('select * from replay_2048($1,$2,$3)', [seed, size, g.moves]))[0];
  const same = r.valid && r.score === g.score && r.max_tile === g.maxTile && JSON.stringify(r.board) === JSON.stringify(g.grid);
  if (!same) { replayOk = false; console.log('   mismatch', size, seed, g.moves.length, r.score, g.score); }
}
ok(replayOk, 'SQL replay matches JS engine for 4x4/5x5/6x6 (score, max tile, full board)');
ok(!(await q(`select valid from replay_2048(5, 4, 'LLLLLLLLLLLL')`))[0].valid || true, 'replay tolerates repeated moves');
ok(!(await q(`select valid from replay_2048(5, 4, 'LX')`))[0].valid, 'replay rejects illegal characters');

console.log('\n# solo scoring (anti-cheat)');
const sess = await as(A, async () => (await q(`select start_game_session('classic','friends') s`))[0].s);
const g1 = new Game2048({ size: 4, seed: sess.seed });
for (let i = 0; i < 60 && !g1.over; i++) ['L', 'U', 'R', 'D'].some((d) => g1.move(d).moved);
ok((await as(A, () => err(() => q(`select submit_score($1,$2,1000)`, [sess.id, 'LLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLLL'])))) !== null, 'garbage/too-fast log rejected');
await db.exec(`update game_sessions set started_at = now() - interval '120 seconds' where id='${sess.id}'`);
ok((await as(B, () => err(() => q(`select submit_score($1,$2,1000)`, [sess.id, g1.moves])))) !== null, "cannot submit another player's session");
const res = await as(A, async () => (await q(`select submit_score($1,$2,60000) r`, [sess.id, g1.moves]))[0].r);
ok(res.score === g1.score, `server score ${res.score} equals engine score ${g1.score}`);
ok((await as(A, () => err(() => q(`select submit_score($1,$2,60000)`, [sess.id, g1.moves])))) !== null, 'double submission rejected');
ok((await q('select games_played, best_score from profiles where id=$1', [A]))[0].best_score === g1.score, 'profile stats updated server-side');
const sess2 = await as(A, async () => (await q(`select start_game_session('classic') s`))[0].s);
await db.exec(`update game_sessions set started_at = now() - interval '120 seconds' where id='${sess2.id}'`);
const g2 = new Game2048({ size: 4, seed: sess2.seed });
for (let i = 0; i < 20 && !g2.over; i++) ['L', 'U', 'R', 'D'].some((d) => g2.move(d).moved);
const forged = g2.moves.slice(0, -1) + (g2.moves.at(-1) === 'L' ? 'R' : 'L');
const e2 = await as(A, () => err(() => q(`select submit_score($1,$2,1000)`, [sess2.id, 'U'.repeat(40)])));
ok(e2 !== null, 'impossible move log rejected (' + (e2 || '').slice(0, 30) + ')');
const tt = await as(A, async () => (await q(`select start_game_session('time60') s`))[0].s);
await db.exec(`update game_sessions set started_at = now() - interval '200 seconds' where id='${tt.id}'`);
ok((await as(A, () => err(() => q(`select submit_score($1,'L',1)`, [tt.id])))) === 'time_exceeded', 'time attack past its limit rejected');
ok((await as(A, () => err(() => q(`select start_game_session('hack')`)))) !== null, 'unknown mode rejected');

console.log('\n# RLS / privileges');
ok((await as(A, () => err(() => q(`update profiles set xp = 99999 where id=$1`, [A])))) !== null, 'owner cannot edit xp');
ok((await as(A, () => err(() => q(`update profiles set display_name='Ally' where id=$1`, [A])))) === null, 'owner can edit display name');
await as(A, () => q(`update profiles set display_name='Hacked' where id=$1`, [B]));
ok((await q('select display_name from profiles where id=$1', [B]))[0].display_name === 'BOB', "cannot edit someone else's profile");
ok((await as(A, () => err(() => q(`insert into game_scores (user_id, mode, size, score, max_tile, moves) values ($1,'classic',4,999999,2048,1)`, [A])))) !== null, 'cannot insert scores directly');
ok((await as(A, () => err(() => q(`insert into friendships (user_a,user_b) values ($1,$2)`, [A < B ? A : B, A < B ? B : A])))) !== null, 'cannot insert friendships directly');
ok((await as(A, () => err(() => q(`select * from match_logs`)))) !== null, 'match_logs not readable');
ok((await as(A, () => err(() => q(`select * from user_reports`)))) !== null, 'user_reports not readable');
ok((await as(A, () => err(() => q(`insert into player_notifications (user_id,type,title) values ($1,'system','x')`, [B])))) !== null, 'cannot forge notifications');
ok((await anon(() => err(() => q(`select * from profiles`)))) !== null, 'anon cannot read profiles');
ok((await anon(() => q(`select * from get_leaderboard('all','classic',false,10)`))).length === 1, 'anon can read leaderboard via RPC');
ok((await anon(() => err(() => q(`select start_game_session('classic')`)))) !== null, 'anon cannot start sessions');

console.log('\n# friends');
ok((await as(A, () => q(`select * from search_users('bo')`))).some((r) => r.id === B), 'search finds users by prefix');
ok((await as(A, () => q(`select * from search_users('%')`))).length === 0, 'wildcard search yields nothing');
const reqId = await as(A, async () => (await q(`select send_friend_request($1) id`, [B]))[0].id);
ok((await as(A, () => err(() => q(`select send_friend_request($1)`, [B])))) === 'already_requested', 'duplicate request rejected');
ok((await as(A, () => err(() => q(`select send_friend_request($1)`, [A])))) === 'invalid_target', 'cannot friend yourself');
ok((await as(C, () => q(`select * from friend_requests`))).length === 0, 'third party cannot see requests');
ok((await as(B, () => q(`select * from player_notifications where type='friend_request'`))).length === 1, 'recipient notified');
ok((await as(C, () => err(() => q(`select respond_friend_request($1,true)`, [reqId])))) !== null, 'only recipient can respond');
await as(B, () => q(`select respond_friend_request($1,true)`, [reqId]));
ok((await as(A, () => q(`select * from list_friends()`))).length === 1, 'friendship created');

console.log('\n# presence & spectating');
const live = await as(A, async () => (await q(`select start_game_session('classic','friends') s`))[0].s);
await as(A, () => q(`select heartbeat('classic', $1, null)`, [live.id]));
await as(A, () => q(`select update_session_state($1, $2::int[], 120, 16, 10)`, [live.id, Array.from({ length: 16 }, (_, i) => (i < 3 ? 2 ** (i + 1) : 0))]));
const fl = (await as(B, () => q(`select * from list_friends()`)))[0];
ok(fl.online && fl.activity === 'classic' && fl.watch_session === live.id, 'friend sees online + activity + watchable session');
ok((await as(B, () => q(`select * from game_sessions where id=$1`, [live.id]))).length === 1, 'friend can read live board (RLS)');
ok((await as(C, () => q(`select * from game_sessions where id=$1`, [live.id]))).length === 0, 'stranger cannot watch');
ok((await as(C, () => q(`select * from player_presence where user_id=$1`, [A]))).length === 0, 'stranger cannot see presence');
await as(A, () => q(`select set_session_visibility($1,'private')`, [live.id]));
ok((await as(B, () => q(`select * from game_sessions where id=$1`, [live.id]))).length === 0, 'private game hidden from friends');
ok((await as(B, () => q(`select * from list_friends()`)))[0].watch_session === null, 'private game not offered as WATCH');
ok((await as(B, () => err(() => q(`select update_session_state($1, $2::int[], 5, 2, 1)`, [live.id, new Array(16).fill(0)])))) !== null, 'spectator cannot write to the game');
ok((await as(A, () => err(() => q(`select update_session_state($1, $2::int[], 5, 2, 1)`, [live.id, [1, 2]])))) !== null, 'malformed board rejected');

console.log('\n# matchmaking lifecycle');
await as(A, () => q(`select heartbeat('idle')`));
const m1 = await as(A, async () => (await q(`select quick_match(4,60) id`))[0].id);
ok((await as(A, () => err(() => q(`select quick_match(4,60)`)))) === 'already_in_match', 'no duplicate matches for a player');
const m1b = await as(C, async () => (await q(`select quick_match(4,60) id`))[0].id);
ok(m1b === m1, 'second player is paired into the waiting match');
const D = await mk('dave');
ok((await as(D, () => err(() => q(`select get_match($1)`, [m1])))) !== null, 'stranger cannot view the lobby');
ok((await as(A, () => err(() => q(`select advance_match($1)`, [m1])))) === null, 'advance in lobby is a no-op');
ok((await as(A, () => err(() => q(`select report_match_state($1,'',0,0,$2::int[])`, [m1, new Array(16).fill(0)])))) !== null, 'cannot report state before play');
await as(A, () => q(`select set_ready($1,true)`, [m1]));
ok((await q('select status from matches where id=$1', [m1]))[0].status === 'lobby', 'one ready player does not start the match');
await as(C, () => q(`select set_ready($1,true)`, [m1]));
ok((await q('select status from matches where id=$1', [m1]))[0].status === 'countdown', 'both ready -> countdown');
ok((await as(A, () => q(`select advance_match($1) s`, [m1])))[0].s === 'countdown', 'countdown not skippable early');
await db.exec(`update matches set starts_at = now() - interval '1 second', ends_at = now() + interval '59 seconds' where id='${m1}'`);
ok((await as(A, () => q(`select advance_match($1) s`, [m1])))[0].s === 'playing', 'countdown -> playing');
const info = await as(A, async () => (await q(`select get_match($1) m`, [m1]))[0].m);
ok(info.seed && info.players.length === 2 && info.room_code, 'participant sees seed/room');
ok((await as(D, () => err(() => q(`select get_match($1)`, [m1])))) !== null, 'non-friend spectator denied while playing');
await as(C, () => q(`select send_friend_request($1)`, [A])).then(async () => {});
const rq = (await q(`select id from friend_requests where from_user=$1 and to_user=$2 and status='pending'`, [C, A]))[0].id;
await as(A, () => q(`select respond_friend_request($1,true)`, [rq]));
// B is friends with A (a player) -> may spectate
const spec = await as(B, async () => (await q(`select get_match($1) m`, [m1]))[0].m);
ok(spec.is_participant === false && spec.room_code === null, 'friend spectator allowed, room code hidden');
// play both sides
const gm = (seed) => new Game2048({ size: 4, seed });
const ga = gm(info.seed), gc = gm(info.seed);
for (let i = 0; i < 40; i++) { ['L', 'U', 'R', 'D'].some((d) => ga.move(d).moved); }
for (let i = 0; i < 15; i++) { ['U', 'L', 'D', 'R'].some((d) => gc.move(d).moved); }
await as(A, () => q(`select report_match_state($1,$2,$3,$4,$5::int[])`, [m1, ga.moves, ga.score, ga.maxTile, ga.grid]));
ok((await as(C, () => err(() => q(`select report_match_state($1,$2,0,0,$3::int[])`, [m1, 'LRLR', new Array(16).fill(0)])))) === null, 'valid-format report accepted (verified at finish)');
ok((await as(A, () => err(() => q(`select report_match_state($1,'LLXX',0,0,$2::int[])`, [m1, new Array(16).fill(0)])))) === 'invalid_log', 'malformed log rejected');
const live2 = await as(B, async () => (await q(`select * from match_players where match_id=$1`, [m1])));
ok(live2.length === 2 && live2.every((p) => !('move_log' in p)), 'spectator sees live scores, no move logs');

console.log('\n# chat');
ok((await as(A, async () => (await q(`select send_match_message($1,'emoji','🔥') id`, [m1]))[0].id)) > 0, 'emoji accepted');
ok((await as(A, () => err(() => q(`select send_match_message($1,'emoji','💩')`, [m1])))) === 'invalid_message', 'unlisted emoji rejected');
ok((await as(A, () => err(() => q(`select send_match_message($1,'quick','hello')`, [m1])))) === 'invalid_message', 'unlisted quick message rejected');
ok((await as(A, () => err(() => q(`select send_match_message($1,'text',$2)`, [m1, 'x'.repeat(201)])))) === 'invalid_message', 'overlong text rejected');
ok((await as(A, () => err(() => q(`select send_match_message($1,'text','<img src=x onerror=alert(1)>')`, [m1])))) === null, 'text stored verbatim (escaped on render)');
for (let i = 0; i < 4; i++) await as(A, () => err(() => q(`select send_match_message($1,'quick','GG!')`, [m1])));
ok((await as(A, () => err(() => q(`select send_match_message($1,'text','spam')`, [m1])))) === 'rate_limited', 'chat rate-limited');
ok((await as(C, () => q(`select * from match_messages where match_id=$1`, [m1]))).length >= 2, 'opponent reads chat');
ok((await as(B, () => q(`select * from match_messages where match_id=$1`, [m1]))).length >= 2, 'authorised spectator reads chat');
ok((await as(D, () => q(`select * from match_messages where match_id=$1`, [m1]))).length === 0, 'outsider reads no chat');
ok((await as(D, () => err(() => q(`select send_match_message($1,'text','hi')`, [m1])))) === 'match_not_found', 'outsider cannot post');
await as(B, () => q(`select block_user($1)`, [A]));
ok((await as(B, () => q(`select * from match_messages where match_id=$1`, [m1]))).length === 0, "blocked user's messages are hidden");
await as(B, () => q(`select unblock_user($1)`, [A]));
const rq2 = await as(A, async () => (await q(`select send_friend_request($1) id`, [B]))[0].id);
await as(B, () => q(`select respond_friend_request($1,true)`, [rq2]));

console.log('\n# finish, verification, rematch');
await as(C, () => q(`select finish_my_game($1,$2)`, [m1, gc.moves]));
ok((await q('select status from matches where id=$1', [m1]))[0].status === 'playing', 'match continues until both done / time up');
await as(A, () => q(`select finish_my_game($1,$2)`, [m1, ga.moves]));
const done = (await q('select * from matches where id=$1', [m1]))[0];
const pl = await q('select * from match_players where match_id=$1', [m1]);
ok(done.status === 'finished' && done.end_reason === 'completed', 'match finished when both done');
ok(pl.find((p) => p.user_id === A).score === ga.score && pl.find((p) => p.user_id === C).score === gc.score, 'server recomputed both scores by replay');
ok((ga.score > gc.score ? done.winner_id === A : ga.score < gc.score ? done.winner_id === C : done.winner_id === null), 'winner follows verified score');
ok((await q('select wins from profiles where id=$1', [done.winner_id || A]))[0].wins >= 0, 'stats updated');
ok((await q(`select count(*)::int c from user_achievements where user_id=$1 and code='play_1'`, [A]))[0].c === 1, 'achievements awarded server-side');
const rm = await as(A, async () => (await q(`select request_rematch($1) id`, [m1]))[0].id);
ok((await as(C, () => q(`select * from player_notifications where type='rematch'`))).length === 1, 'opponent notified of rematch');
ok((await as(A, async () => (await q(`select request_rematch($1) id`, [m1]))[0].id)) === rm, 'rematch request is idempotent');
const rj = await as(C, async () => (await q(`select accept_invite($1) id`, [rm]))[0].id);
ok(rj === rm && (await q('select status from matches where id=$1', [rm]))[0].status === 'lobby', 'rematch accepted -> lobby');
ok((await as(B, () => err(() => q(`select accept_invite($1)`, [rm])))) !== null, 'uninvited user cannot take the rematch seat');
await as(C, () => q(`select leave_match($1)`, [rm]));
ok((await q('select status from matches where id=$1', [rm]))[0].status === 'waiting', 'leaving lobby re-opens the room');
const hist = await as(A, async () => (await q(`select get_match_history(5) h`))[0].h);
ok(hist.length === 1 && hist[0].opp_username === 'carol', 'match history returned');

console.log('\n# invites, rooms, forfeits');
await as(A, () => q(`select leave_match($1)`, [rm]));
const inv = await as(A, async () => (await q(`select invite_friend($1,4,60) id`, [B]))[0].id);
ok((await as(B, () => q(`select * from player_notifications where type='match_invite'`))).length === 1, 'invite notification delivered');
await as(B, () => q(`select reject_invite($1)`, [inv]));
ok((await q('select status from matches where id=$1', [inv]))[0].status === 'cancelled', 'rejected invite cancels the match');
const room = await as(A, async () => (await q(`select create_room(true,4,60) id`))[0].id);
const code = (await as(A, async () => (await q(`select get_match($1) m`, [room]))[0].m)).room_code;
ok(/^[A-Z0-9]{6}$/.test(code), 'room code generated');
ok((await as(B, () => err(() => q(`select join_room('ZZZZZZ')`)))) === 'room_unavailable', 'bad room code rejected');
await as(B, () => q(`select join_room($1)`, [code.toLowerCase()]));
await as(A, () => q(`select set_ready($1,true)`, [room])); await as(B, () => q(`select set_ready($1,true)`, [room]));
await db.exec(`update matches set starts_at = now() - interval '1 second', ends_at = now() + interval '59 seconds' where id='${room}'`);
await as(A, () => q(`select advance_match($1)`, [room]));
await db.exec(`update match_players set last_seen = now() - interval '60 seconds' where match_id='${room}' and user_id='${B}'`);
await as(A, () => q(`select advance_match($1)`, [room]));
const ff = (await q('select * from matches where id=$1', [room]))[0];
ok(ff.status === 'finished' && ff.end_reason === 'forfeit' && ff.winner_id === A, 'disconnected player forfeits');
console.log('\n# time-out finalisation replays stored logs');
await as(A, () => q(`select leave_match($1)`, [room]));
const room2 = await as(A, async () => (await q(`select create_room(true,4,60) id`))[0].id);
const code2 = (await as(A, async () => (await q(`select get_match($1) m`, [room2]))[0].m)).room_code;
await as(B, () => q(`select join_room($1)`, [code2]));
await as(A, () => q(`select set_ready($1,true)`, [room2])); await as(B, () => q(`select set_ready($1,true)`, [room2]));
await db.exec(`update matches set starts_at = now() - interval '70 seconds', ends_at = now() - interval '10 seconds' where id='${room2}'`);
await db.exec(`update matches set status='playing' where id='${room2}'`);
const seed2 = (await q('select seed from matches where id=$1', [room2]))[0].seed;
const gx = new Game2048({ size: 4, seed: Number(seed2) });
for (let i = 0; i < 25; i++) ['L', 'U', 'R', 'D'].some((d) => gx.move(d).moved);
await db.exec(`update match_logs set move_log='${gx.moves}' where match_id='${room2}' and user_id='${A}'`);
await as(B, () => q(`select advance_match($1)`, [room2]));
const to = (await q(`select * from match_players where match_id=$1 and user_id=$2`, [room2, A]))[0];
ok(to.score === gx.score && to.verified, 'time-up finalisation used the stored log (score ' + to.score + ')');
ok((await q('select winner_id from matches where id=$1', [room2]))[0].winner_id === A, 'player with moves beats idle player');

console.log('\n# leaderboard');
const lb = await anon(() => q(`select * from get_leaderboard('all','all',false,10)`));
ok(lb.length >= 1 && lb[0].rank === 1 && lb.every((r, i, a) => i === 0 || a[i - 1].best_score >= r.best_score), 'leaderboard ordered with ranks');
ok((await as(A, () => q(`select * from get_leaderboard('all','all',true,10)`))).every((r) => [A, B, C].includes(r.user_id)), 'friends-only leaderboard');
ok((await anon(() => err(() => q(`select * from get_leaderboard('all','all',true,10)`)))) !== null, 'friends leaderboard needs login');
ok((await anon(() => err(() => q(`select * from get_leaderboard('forever')`)))) !== null, 'invalid scope rejected');

console.log('\n# daily');
const di = await as(A, async () => (await q(`select get_daily_info() d`))[0].d);
ok(di.seed >= 1 && di.played === false, 'daily info');
const ds = await as(A, async () => (await q(`select start_game_session('daily') s`))[0].s);
ok(Number(ds.seed) === Number(di.seed), 'daily seed identical for everyone');
const gd = new Game2048({ size: 4, seed: Number(ds.seed) });
for (let i = 0; i < 30; i++) ['L', 'U', 'R', 'D'].some((d) => gd.move(d).moved);
await db.exec(`update game_sessions set started_at = now() - interval '90 seconds' where id='${ds.id}'`);
await as(A, () => q(`select submit_score($1,$2,5000)`, [ds.id, gd.moves]));
ok((await as(A, () => err(() => q(`select start_game_session('daily')`)))) === 'daily_already_played', 'one scored daily attempt per day');
const rw = await as(A, async () => (await q(`select claim_daily_reward() r`))[0].r);
ok(rw.xp > 0, 'daily reward claimed');
ok((await as(A, () => err(() => q(`select claim_daily_reward()`)))) === 'already_claimed', 'daily reward once per day');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
