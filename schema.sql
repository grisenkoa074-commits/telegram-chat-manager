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


-- Multi-user invitation access and tenant-scoped settings/templates.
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

-- Custodial internal wallet ledger. Deposits are credited only after verified Crypto Pay invoice_paid webhook.
CREATE TABLE IF NOT EXISTS wallet_balances (
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
  amount TEXT NOT NULL DEFAULT '0',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(user_id, asset)
);
CREATE TABLE IF NOT EXISTS wallet_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
  amount TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(entry_type, reference_id, user_id)
);
CREATE TABLE IF NOT EXISTS crypto_deposits (
  invoice_id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
  amount TEXT NOT NULL,
  payload TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  paid_asset TEXT,
  paid_amount TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);
CREATE TABLE IF NOT EXISTS wallet_addresses (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  label TEXT NOT NULL,
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, asset, network, address)
);

CREATE TABLE IF NOT EXISTS wallet_withdrawals (
  withdrawal_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  amount TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  client_withdrawal_id TEXT NOT NULL UNIQUE,
  xrocket_withdrawal_id TEXT,
  tx_hash TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_wallet_withdrawals_queue ON wallet_withdrawals(status,created_at);

CREATE TABLE IF NOT EXISTS internal_checks (
  check_id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  creator_id INTEGER NOT NULL,
  redeemed_by INTEGER,
  asset TEXT NOT NULL,
  amount TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  redeemed_at TEXT
);


-- Lifetime premium unlocks and idempotent Telegram Stars receipts.
CREATE TABLE IF NOT EXISTS premium_access (
  user_id INTEGER PRIMARY KEY,
  purchased_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  telegram_payment_charge_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stars_payments (
  telegram_payment_charge_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS internal_check_fees (
  check_id TEXT PRIMARY KEY,
  fee_amount TEXT NOT NULL DEFAULT '0'
);


-- Telegram Stars deposits converted to internal USD/USDT balances.
CREATE TABLE IF NOT EXISTS stars_deposits (
  payload TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL CHECK(asset IN ('USD','USDT')),
  amount TEXT NOT NULL,
  stars_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  telegram_payment_charge_id TEXT UNIQUE,
  quoted_usd_rate TEXT,
  markup_pct TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);


-- Stars-to-crypto exchange requests. Stars are not credited as crypto until the owner confirms conversion.
CREATE TABLE IF NOT EXISTS exchange_drafts (
  user_id INTEGER PRIMARY KEY,
  asset TEXT,
  stage TEXT NOT NULL DEFAULT 'asset',
  stars_amount INTEGER,
  destination TEXT,
  address TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS exchange_orders (
  order_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL,
  asset TEXT NOT NULL,
  stars_amount INTEGER NOT NULL,
  destination TEXT NOT NULL CHECK(destination IN ('internal','external')),
  address TEXT,
  quoted_amount TEXT,
  quote_price TEXT,
  markup_pct TEXT,
  status TEXT NOT NULL DEFAULT 'pending_payment',
  telegram_payment_charge_id TEXT UNIQUE,
  payout_amount TEXT,
  payout_status TEXT,
  payout_client_id TEXT,
  payout_withdrawal_id TEXT,
  payout_tx_hash TEXT,
  payout_error TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_exchange_orders_user ON exchange_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exchange_orders_status ON exchange_orders(status, created_at);
