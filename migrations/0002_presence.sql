ALTER TABLE chat_sessions ADD COLUMN last_seen_at TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_chat_sessions_last_seen
  ON chat_sessions(last_seen_at);
