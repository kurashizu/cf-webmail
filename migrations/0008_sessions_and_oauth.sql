-- Migration 0008: move login sessions from KV to D1, and add the OAuth 2.1
-- tables behind the /mcp endpoint.
--
-- Sessions used to live in one KV JSON array per account
-- (`sessions:<accountId>`), rewritten on every login and every lastSeen
-- bump. KV allows ~1 write/sec per key and is eventually consistent, so
-- concurrent devices clobbered each other's entries and a throttled write
-- signed the request out. One row per session removes both problems: a
-- lastSeen bump is a single-row UPDATE, and revoking a device is a DELETE.
-- Existing KV sessions are migrated lazily on first use (see
-- src/lib/server/auth/session.js), so nobody is signed out by the deploy.

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,                      -- uuid, embedded in the session JWT
  account_id TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires_at INTEGER NOT NULL                -- idle expiry, slides forward with activity
);

CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id, last_seen);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- OAuth clients, created by Dynamic Client Registration (RFC 7591) — this is
-- how MCP clients such as Claude's custom connectors register themselves.
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id TEXT PRIMARY KEY,
  client_secret_hash TEXT,                   -- SHA-256 hex; NULL for public (PKCE-only) clients
  client_name TEXT,
  redirect_uris TEXT NOT NULL,               -- JSON array of exact-match redirect URIs
  token_endpoint_auth_method TEXT NOT NULL DEFAULT 'none',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER                       -- NULL until a user approves it; unused ones are pruned by cron
);

-- Short-lived, single-use authorization codes (PKCE S256 required).
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,                -- SHA-256 hex of the code
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_codes_expires ON oauth_codes(expires_at);

-- Opaque access and refresh tokens. Only hashes are stored.
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash TEXT PRIMARY KEY,               -- SHA-256 hex of the token
  kind TEXT NOT NULL,                        -- 'access' / 'refresh'
  client_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  resource TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_oauth_tokens_account ON oauth_tokens(account_id);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_expires ON oauth_tokens(expires_at);
