-- Migration 0010: long-lived per-account API keys for third-party scripts.
-- Only the SHA-256 hash of a key is stored; the plaintext is shown once.

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,                        -- last 4 characters, to tell keys apart
  scopes TEXT NOT NULL,                      -- space-separated
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_api_keys_account ON api_keys(account_id);
