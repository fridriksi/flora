-- Æfingatöflur: ein lína fyrir hverja æfingu (hópur á tilteknum vikudegi)
CREATE TABLE IF NOT EXISTS practices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  club_id INTEGER NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL,
  age TEXT NOT NULL DEFAULT '',          -- t.d. „1.–2. bekkur“, „U14“, „Fullorðnir“
  gender TEXT NOT NULL DEFAULT '',       -- '' (öll) | kk | kvk
  day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 7),   -- 1 = mánudagur … 7 = sunnudagur
  start_time TEXT NOT NULL,              -- HH:MM
  end_time TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  coach TEXT NOT NULL DEFAULT '',
  abler_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS practices_club ON practices(club_id, day, start_time);
CREATE INDEX IF NOT EXISTS practices_day ON practices(day, start_time);
