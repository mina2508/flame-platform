-- 2026-12-12 API reliability audit (applied to flame-db the same day).
-- Idempotency keys for writes (src/idempotency.js); cleaned nightly after 24 h.
CREATE TABLE IF NOT EXISTS IdempotencyKey (
  key TEXT PRIMARY KEY, method TEXT NOT NULL, path TEXT NOT NULL,
  status INTEGER, body TEXT, contentType TEXT, createdAt INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_idem_created ON IdempotencyKey(createdAt);
-- Digest emails: when this subscription was last sent (no duplicates on re-runs).
ALTER TABLE Subscription ADD COLUMN lastSentAt TEXT;
-- One morning assembly per school per day, also when two arrive at once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_fs_assembly_day ON FormSubmission(schoolId, substr(sessionDate,1,10)) WHERE formType = 'morning_assembly';
-- Nightly cleanup of old rate-limit windows.
CREATE INDEX IF NOT EXISTS idx_ratelimit_window ON RateLimit(windowStart);
