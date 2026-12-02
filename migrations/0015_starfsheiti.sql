-- Starfsheiti notenda (t.d. framkvæmdastjóri, fjármálastjóri), birt í notendalista vefumsjónar
ALTER TABLE users ADD COLUMN job_title TEXT NOT NULL DEFAULT '';
