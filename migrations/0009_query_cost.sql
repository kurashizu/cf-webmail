-- Migration 0009: keep D1 rows-read per request flat as mail grows.
--
-- Before this, every page load ran COUNT(*) / LIKE '%\Seen%' scans over a
-- whole folder (sidebar unread + Starred counts, list totals, quota checks,
-- /api/storage every minute), and search scanned every message in the
-- account. D1 bills by rows read, so cost grew with mailbox size.
--
-- 1. folder_stats / attachment_stats: per-(account, folder) counters kept
--    exact by triggers on messages / attachments. Triggers run inside the
--    same statement as the write, so every code path (inbound, outbound,
--    drafts, bulk move/flag, trash sweep, account delete, MCP mark_read,
--    raw SQL) keeps them right without app code having to remember.
-- 2. messages_fts: FTS5 trigram index over the searchable columns, kept in
--    sync by triggers. Trigram keeps the old substring semantics (including
--    CJK text) for search terms of 3+ characters; shorter terms fall back
--    to the old per-account LIKE scan in app code.
-- 3. New indexes: (account_id, folder, received_at, id) for keyset paging
--    and a partial index for the Starred view.
--
-- Purely additive: no table, column or index is dropped or renamed and no
-- existing row is rewritten. Old code runs unchanged against this schema,
-- and because the triggers fire on every write, the counters and the FTS
-- index stay exact even while an older Worker version is serving traffic.
--
-- Flags are a JSON text array (e.g. ["\\Seen"]); instr(flags, '\Seen') > 0
-- matches exactly what the app writes.
--
-- Apply before deploying the new code (the new code reads these tables).

-- --- 1. counters -------------------------------------------------------------

CREATE TABLE IF NOT EXISTS folder_stats (
  account_id TEXT NOT NULL,
  folder TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,             -- messages in folder
  unseen INTEGER NOT NULL DEFAULT 0,            -- without \Seen
  flagged INTEGER NOT NULL DEFAULT 0,           -- with \Flagged
  with_attachments INTEGER NOT NULL DEFAULT 0,  -- has_attachments = 1
  size_bytes INTEGER NOT NULL DEFAULT 0,        -- SUM(messages.size)
  PRIMARY KEY (account_id, folder)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS attachment_stats (
  account_id TEXT PRIMARY KEY,
  total INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0         -- SUM(attachments.size)
) WITHOUT ROWID;

DELETE FROM folder_stats;
INSERT INTO folder_stats (account_id, folder, total, unseen, flagged, with_attachments, size_bytes)
SELECT account_id, folder,
       COUNT(*),
       SUM(instr(flags, '\Seen') = 0),
       SUM(instr(flags, '\Flagged') > 0),
       SUM(has_attachments != 0),
       COALESCE(SUM(size), 0)
  FROM messages
 GROUP BY account_id, folder;

DELETE FROM attachment_stats;
INSERT INTO attachment_stats (account_id, total, size_bytes)
SELECT account_id, COUNT(*), COALESCE(SUM(size), 0)
  FROM attachments
 GROUP BY account_id;

-- Two-step "ensure row, then add" instead of an UPSERT: inside a trigger the
-- outer statement's conflict policy (the app uses INSERT OR IGNORE) wins, and
-- OR IGNORE + UPDATE behaves the same under every outer policy.
CREATE TRIGGER IF NOT EXISTS messages_stats_ai AFTER INSERT ON messages BEGIN
  INSERT OR IGNORE INTO folder_stats (account_id, folder) VALUES (NEW.account_id, NEW.folder);
  UPDATE folder_stats
     SET total = total + 1,
         unseen = unseen + (instr(NEW.flags, '\Seen') = 0),
         flagged = flagged + (instr(NEW.flags, '\Flagged') > 0),
         with_attachments = with_attachments + (NEW.has_attachments != 0),
         size_bytes = size_bytes + COALESCE(NEW.size, 0)
   WHERE account_id = NEW.account_id AND folder = NEW.folder;
END;

CREATE TRIGGER IF NOT EXISTS messages_stats_ad AFTER DELETE ON messages BEGIN
  UPDATE folder_stats
     SET total = total - 1,
         unseen = unseen - (instr(OLD.flags, '\Seen') = 0),
         flagged = flagged - (instr(OLD.flags, '\Flagged') > 0),
         with_attachments = with_attachments - (OLD.has_attachments != 0),
         size_bytes = size_bytes - COALESCE(OLD.size, 0)
   WHERE account_id = OLD.account_id AND folder = OLD.folder;
END;

CREATE TRIGGER IF NOT EXISTS messages_stats_au
AFTER UPDATE OF account_id, folder, flags, has_attachments, size ON messages BEGIN
  UPDATE folder_stats
     SET total = total - 1,
         unseen = unseen - (instr(OLD.flags, '\Seen') = 0),
         flagged = flagged - (instr(OLD.flags, '\Flagged') > 0),
         with_attachments = with_attachments - (OLD.has_attachments != 0),
         size_bytes = size_bytes - COALESCE(OLD.size, 0)
   WHERE account_id = OLD.account_id AND folder = OLD.folder;
  INSERT OR IGNORE INTO folder_stats (account_id, folder) VALUES (NEW.account_id, NEW.folder);
  UPDATE folder_stats
     SET total = total + 1,
         unseen = unseen + (instr(NEW.flags, '\Seen') = 0),
         flagged = flagged + (instr(NEW.flags, '\Flagged') > 0),
         with_attachments = with_attachments + (NEW.has_attachments != 0),
         size_bytes = size_bytes + COALESCE(NEW.size, 0)
   WHERE account_id = NEW.account_id AND folder = NEW.folder;
END;

CREATE TRIGGER IF NOT EXISTS attachments_stats_ai AFTER INSERT ON attachments BEGIN
  INSERT OR IGNORE INTO attachment_stats (account_id) VALUES (NEW.account_id);
  UPDATE attachment_stats
     SET total = total + 1, size_bytes = size_bytes + COALESCE(NEW.size, 0)
   WHERE account_id = NEW.account_id;
END;

CREATE TRIGGER IF NOT EXISTS attachments_stats_ad AFTER DELETE ON attachments BEGIN
  UPDATE attachment_stats
     SET total = total - 1, size_bytes = size_bytes - COALESCE(OLD.size, 0)
   WHERE account_id = OLD.account_id;
END;

CREATE TRIGGER IF NOT EXISTS attachments_stats_au AFTER UPDATE OF account_id, size ON attachments BEGIN
  UPDATE attachment_stats
     SET total = total - 1, size_bytes = size_bytes - COALESCE(OLD.size, 0)
   WHERE account_id = OLD.account_id;
  INSERT OR IGNORE INTO attachment_stats (account_id) VALUES (NEW.account_id);
  UPDATE attachment_stats
     SET total = total + 1, size_bytes = size_bytes + COALESCE(NEW.size, 0)
   WHERE account_id = NEW.account_id;
END;

-- --- 2. full-text search -----------------------------------------------------

-- The FTS rowid mirrors messages.rowid so deletes are a point lookup; results
-- are joined back on msg_id (the real primary key), so a stale rowid can never
-- return the wrong message.
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  msg_id UNINDEXED,
  subject, from_addr, from_name, to_addrs, cc_addrs, preview,
  tokenize = 'trigram'
);

DELETE FROM messages_fts;
INSERT INTO messages_fts (rowid, msg_id, subject, from_addr, from_name, to_addrs, cc_addrs, preview)
SELECT rowid, id, subject, from_addr, from_name, to_addrs, cc_addrs, preview FROM messages;

CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
  INSERT OR REPLACE INTO messages_fts (rowid, msg_id, subject, from_addr, from_name, to_addrs, cc_addrs, preview)
  VALUES (NEW.rowid, NEW.id, NEW.subject, NEW.from_addr, NEW.from_name, NEW.to_addrs, NEW.cc_addrs, NEW.preview);
END;

CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
  DELETE FROM messages_fts WHERE rowid = OLD.rowid;
END;

CREATE TRIGGER IF NOT EXISTS messages_fts_au
AFTER UPDATE OF subject, from_addr, from_name, to_addrs, cc_addrs, preview ON messages BEGIN
  DELETE FROM messages_fts WHERE rowid = OLD.rowid;
  INSERT OR REPLACE INTO messages_fts (rowid, msg_id, subject, from_addr, from_name, to_addrs, cc_addrs, preview)
  VALUES (NEW.rowid, NEW.id, NEW.subject, NEW.from_addr, NEW.from_name, NEW.to_addrs, NEW.cc_addrs, NEW.preview);
END;

-- --- 3. indexes --------------------------------------------------------------

-- Folder list, newest first, with id as the tie-breaker the keyset cursor uses.
CREATE INDEX IF NOT EXISTS idx_messages_folder_page
  ON messages(account_id, folder, received_at DESC, id DESC);

-- Starred view: only flagged rows are indexed. Queries must repeat the
-- WHERE expression exactly for the planner to pick it.
CREATE INDEX IF NOT EXISTS idx_messages_flagged_page
  ON messages(account_id, received_at DESC, id DESC)
  WHERE instr(flags, '\Flagged') > 0;

-- Nothing is dropped: this migration only adds tables, triggers and indexes,
-- so a rollback of the Worker to the previous version keeps working against
-- this schema (the old indexes it relies on are still here).
