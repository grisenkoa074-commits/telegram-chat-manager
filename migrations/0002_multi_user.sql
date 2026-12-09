-- Multi-user isolation: each invited Telegram user owns separate settings and templates.
CREATE TABLE IF NOT EXISTS authorized_users (
  telegram_user_id INTEGER PRIMARY KEY,
  invited_by INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_settings (
  owner_user_id INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(owner_user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_user_settings_owner ON user_settings(owner_user_id);

CREATE TABLE IF NOT EXISTS user_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_user_id INTEGER NOT NULL,
  command TEXT NOT NULL,
  text TEXT NOT NULL,
  media_type TEXT,
  file_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(owner_user_id, command)
);
CREATE INDEX IF NOT EXISTS idx_user_templates_owner ON user_templates(owner_user_id);
