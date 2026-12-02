-- Óskalisti: gestir merkja við plöntur (listinn sjálfur er geymdur í vafra gestsins).
-- Hver merking eða afmerking er skráð nafnlaust (+1 / -1) svo sjá megi hvað er vinsælast.
CREATE TABLE wishlist_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL CHECK (delta IN (1, -1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX wishlist_plant ON wishlist_events(plant_id);
CREATE INDEX wishlist_time ON wishlist_events(created_at);
