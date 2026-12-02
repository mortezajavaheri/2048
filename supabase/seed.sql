-- 2048 ARENA - reference data (achievements). Repeatable.
insert into public.achievements (code, name, description, icon, xp, category, sort_order) values
  ('play_1',      'First Steps',       'Finish your first game',            '👣',  10, 'games',   10),
  ('play_10',     'Getting Hooked',    'Play 10 games',                     '🎮',  30, 'games',   20),
  ('play_100',    'Centurion',         'Play 100 games',                    '💯', 150, 'games',   30),
  ('reach_512',   'Warming Up',        'Reach the 512 tile',                '🔥',  20, 'tiles',   40),
  ('reach_1024',  'Almost There',      'Reach the 1024 tile',               '⚡',  40, 'tiles',   50),
  ('first_2048',  'First 2048',        'Reach the 2048 tile',               '🏆', 100, 'tiles',   60),
  ('reach_4096',  'Beyond Limits',     'Reach the 4096 tile',               '💎', 200, 'tiles',   70),
  ('reach_8192',  'Legend',            'Reach the 8192 tile',               '👑', 400, 'tiles',   80),
  ('score_5000',  'Point Collector',   'Score 5,000 points in one game',    '⭐',  30, 'score',   90),
  ('score_10000', 'Ten Thousand',      'Score 10,000 points in one game',   '🌟',  80, 'score',  100),
  ('score_25000', 'Score Machine',     'Score 25,000 points in one game',   '🚀', 200, 'score',  110),
  ('first_win',   'First Blood',       'Win your first online match',       '⚔️',  50, 'versus', 120),
  ('win_10',      'Arena Veteran',     'Win 10 online matches',             '🛡️', 200, 'versus', 130),
  ('beat_friend', 'Friendly Rivalry',  'Beat a friend in a match',          '🤝',  60, 'versus', 140),
  ('daily_5',     'Daily Devotee',     'Complete five daily challenges',    '📅', 100, 'daily',  150),
  ('streak_3',    'On a Roll',         'Claim daily rewards three days in a row', '🔁', 50, 'daily', 160)
on conflict (code) do update set
  name = excluded.name, description = excluded.description, icon = excluded.icon,
  xp = excluded.xp, category = excluded.category, sort_order = excluded.sort_order;
