-- Leikir frá sérsamböndum: auðkenni leiks í leikjadagskránni (t.d. „kki:12345“)
ALTER TABLE events ADD COLUMN game_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS events_game ON events(game_id);
