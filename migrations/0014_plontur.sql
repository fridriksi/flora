-- Plöntuskrá Flóru: ein lína fyrir hverja plöntu (tegund eða sort)
CREATE TABLE plants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  latin TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  rock TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  height TEXT NOT NULL DEFAULT '',
  light TEXT NOT NULL DEFAULT '',
  hardiness TEXT NOT NULL DEFAULT '',
  bloom TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  uses TEXT NOT NULL DEFAULT '',
  in_stock TEXT NOT NULL DEFAULT '',
  price TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX plants_cat ON plants(status, category, name);
