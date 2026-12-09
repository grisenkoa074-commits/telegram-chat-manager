PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS connections (
  business_connection_id TEXT PRIMARY KEY,
  owner_user_id INTEGER NOT NULL,
  user_chat_id INTEGER NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 0,
  rights_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_connection_id TEXT NOT NULL,
  chat_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  sender_id INTEGER,
  sender_name TEXT,
  username TEXT,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  text TEXT NOT NULL DEFAULT '',
  media_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  edited_at TEXT,
  UNIQUE(business_connection_id, chat_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_messages_history
  ON messages(business_connection_id, chat_id, id DESC);

CREATE TABLE IF NOT EXISTS chat_controls (
  business_connection_id TEXT NOT NULL,
  chat_id INTEGER NOT NULL,
  ai_paused INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(business_connection_id, chat_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  command TEXT NOT NULL UNIQUE,
  text TEXT NOT NULL,
  media_type TEXT,
  file_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admin_state (
  admin_id INTEGER PRIMARY KEY,
  state TEXT NOT NULL,
  payload TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_updates (
  update_id INTEGER PRIMARY KEY,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_connection_id TEXT NOT NULL,
  chat_id INTEGER NOT NULL,
  customer_name TEXT,
  username TEXT,
  summary TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(business_connection_id, chat_id)
);
