-- Migration 004: hide/publish, byte-for-byte original storage metadata, and soft-delete trash.
-- Always back up D1 before running!
-- Local:  npx wrangler d1 execute vanpics-db --local  --file=cms-worker/db/migrations/004-cms-features.sql
-- Remote: npx wrangler d1 execute vanpics-db --remote --file=cms-worker/db/migrations/004-cms-features.sql

ALTER TABLE photos ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photos ADD COLUMN deleted_at TEXT;
ALTER TABLE photos ADD COLUMN original_key TEXT;
ALTER TABLE photos ADD COLUMN original_filename TEXT;
ALTER TABLE photos ADD COLUMN original_mime TEXT;
ALTER TABLE photos ADD COLUMN original_size INTEGER;

ALTER TABLE videos ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE videos ADD COLUMN deleted_at TEXT;

CREATE INDEX IF NOT EXISTS idx_photos_visibility ON photos(deleted_at, is_hidden);
CREATE INDEX IF NOT EXISTS idx_videos_visibility ON videos(deleted_at, is_hidden);
