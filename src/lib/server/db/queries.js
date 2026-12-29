// D1 query helpers — plain JS because the vite plugin bundles this directly.
// Schema is in migrations/0001_init.sql.

/**
 * Generate a uuid v4.
 */
export function uuid() {
	return crypto.randomUUID();
}

// --- accounts -------------------------------------------------------------

/**
 * Find an account by full email.
 * @param {D1Database} db
 * @param {string} email
 */
export async function findAccountByEmail(db, email) {
	return db
		.prepare('SELECT * FROM accounts WHERE email = ?')
		.bind(email.toLowerCase())
		.first();
}

/**
 * Find an account by local part.
 */
export async function findAccountByLocalPart(db, localPart) {
	return db
		.prepare('SELECT * FROM accounts WHERE local_part = ?')
		.bind(localPart.toLowerCase())
		.first();
}

/**
 * Find an account by id.
 */
export async function findAccountById(db, id) {
	return db
		.prepare('SELECT * FROM accounts WHERE id = ?')
		.bind(id)
		.first();
}

/**
 * Look up just the storage backend for an account — a lean query for API
 * routes that only need to pick the right storage adapter, not the full row.
 */
export async function getAccountStorageBackend(db, id) {
	const row = await db
		.prepare('SELECT storage_backend FROM accounts WHERE id = ?')
		.bind(id)
		.first();
	return row?.storage_backend || 'r2';
}

/**
 * Create a new account.
 */
export async function createAccount(db, account) {
	const now = Date.now();
	await db
		.prepare(
			`INSERT INTO accounts (
				id, local_part, email, display_name,
				password_hash, password_salt, password_iters,
				role, storage_backend, created_at, updated_at,
				registration_status, registration_via, registration_ip,
				registration_note, registration_meta
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			account.id,
			account.localPart.toLowerCase(),
			account.email.toLowerCase(),
			account.displayName ?? null,
			account.passwordHash,
			account.passwordSalt,
			account.passwordIters ?? 600_000,
			account.role ?? 'user',
			account.storageBackend ?? 'r2',
			now,
			now,
			account.registrationStatus ?? 'active',
			account.registrationVia ?? 'invite',
			account.registrationIp ?? null,
			account.registrationNote ?? null,
			account.registrationMeta ? JSON.stringify(account.registrationMeta) : null
		)
		.run();
}

export async function setRegistrationStatus(db, accountId, status) {
	await db
		.prepare('UPDATE accounts SET registration_status = ?, updated_at = ? WHERE id = ?')
		.bind(status, Date.now(), accountId)
		.run();
}

export async function updateAccountProfile(db, accountId, displayName) {
	await db
		.prepare('UPDATE accounts SET display_name = ?, updated_at = ? WHERE id = ?')
		.bind(displayName || null, Date.now(), accountId)
		.run();
}

export async function updateAccountPassword(db, accountId, passwordHash, passwordSalt, passwordIters = 100_000) {
	await db
		.prepare(
			'UPDATE accounts SET password_hash = ?, password_salt = ?, password_iters = ?, updated_at = ? WHERE id = ?'
		)
		.bind(passwordHash, passwordSalt, passwordIters, Date.now(), accountId)
		.run();
}

export async function listAccounts(db) {
	// Per-account figures come from folder_stats (kept exact by triggers, see
	// migrations/0009_query_cost.sql) instead of a JOIN over every message.
	// last_message_at reads the newest row of each folder through
	// idx_messages_folder_page: one index probe per folder.
	const result = await db
		.prepare(
			`SELECT a.id, a.local_part, a.email, a.display_name, a.role,
			        a.created_at, a.updated_at,
			        a.quota_bytes, a.quota_messages, a.storage_used_bytes, a.storage_backend,
			        a.registration_status, a.registration_via, a.registration_note,
			        a.registration_ip, a.registration_meta,
			        a.daily_send_quota, a.daily_send_count, a.daily_send_day,
			        COALESCE((SELECT SUM(s.total) FROM folder_stats s WHERE s.account_id = a.id), 0) AS message_count,
			        COALESCE((SELECT s.unseen FROM folder_stats s WHERE s.account_id = a.id AND s.folder = 'INBOX'), 0) AS unread_count,
			        (SELECT MAX((SELECT m.received_at FROM messages m
			                      WHERE m.account_id = s.account_id AND m.folder = s.folder
			                      ORDER BY m.received_at DESC, m.id DESC LIMIT 1))
			           FROM folder_stats s WHERE s.account_id = a.id AND s.total > 0) AS last_message_at,
			        COALESCE((SELECT SUM(s.with_attachments) FROM folder_stats s WHERE s.account_id = a.id), 0) AS messages_with_attachments
			   FROM accounts a
			  ORDER BY a.created_at ASC`
		)
		.all();
	return result.results || [];
}

/** Just the ids, for jobs that loop over every account (cron). */
export async function listAccountIds(db) {
	const result = await db.prepare('SELECT id FROM accounts ORDER BY created_at ASC').all();
	return (result.results || []).map((row) => row.id);
}

export async function updateAccountByAdmin(db, accountId, displayName, role) {
	await db
		.prepare('UPDATE accounts SET display_name = ?, role = ?, updated_at = ? WHERE id = ?')
		.bind(displayName || null, role, Date.now(), accountId)
		.run();
}

export async function listAccountStorageKeys(db, accountId) {
	const result = await db
		.prepare(
			`SELECT body_html_key AS storage_key FROM messages WHERE account_id = ? AND body_html_key IS NOT NULL
			 UNION ALL SELECT body_text_key FROM messages WHERE account_id = ? AND body_text_key IS NOT NULL
			 UNION ALL SELECT r2_key FROM attachments WHERE account_id = ?`
		)
		.bind(accountId, accountId, accountId)
		.all();
	return (result.results || []).map((row) => row.storage_key).filter(Boolean);
}

export async function deleteAccountData(db, accountId) {
	await db.batch([
		db.prepare('DELETE FROM attachments WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM messages WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM folders WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM folder_stats WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM attachment_stats WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM oauth_tokens WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM oauth_codes WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM api_keys WHERE account_id = ?').bind(accountId),
		db.prepare('UPDATE invite_codes SET consumed_by = NULL WHERE consumed_by = ?').bind(accountId),
		db.prepare('DELETE FROM accounts WHERE id = ?').bind(accountId)
	]);
	// accounts row is gone; storage counter goes with it. Cron reconciliation
	// (which sums by account_id) will simply skip this account.
}

// --- folders --------------------------------------------------------------

const DEFAULT_FOLDERS = ['INBOX', 'Sent', 'Drafts', 'Trash', 'Starred'];

/**
 * Ensure the default folder rows exist for an account.
 */
export async function ensureFolders(db, accountId) {
	const now = Date.now();
	const stmt = db.prepare(
		`INSERT OR IGNORE INTO folders (account_id, name, unread_count, total_count, last_message_at)
		 VALUES (?, ?, 0, 0, NULL)`
	);
	for (const name of DEFAULT_FOLDERS) {
		await stmt.bind(accountId, name).run();
	}
}

/**
 * Get all folders for an account, in a stable order.
 * Counts come from folder_stats (one row per folder), so this reads a handful
 * of rows however big the mailbox is. Starred is a view over every non-Trash
 * folder: its total is the sum of their flagged counts.
 */
export async function listFolders(db, accountId) {
	const result = await db
		.prepare(
			`SELECT f.name,
			        CASE WHEN f.name = 'Starred' THEN 0 ELSE COALESCE(s.unseen, 0) END AS unread_count,
			        f.total_count,
			        f.last_message_at,
			        CASE
			          WHEN f.name = 'Starred' THEN (SELECT COALESCE(SUM(x.flagged), 0) FROM folder_stats x
			                WHERE x.account_id = f.account_id AND x.folder != 'Trash')
			          ELSE COALESCE(s.total, 0)
			        END AS computed_total
			   FROM folders f
			   LEFT JOIN folder_stats s ON s.account_id = f.account_id AND s.folder = f.name
			  WHERE f.account_id = ?
			  ORDER BY CASE f.name
			            WHEN 'INBOX' THEN 0
			            WHEN 'Starred' THEN 1
			            WHEN 'Sent' THEN 2
			            WHEN 'Drafts' THEN 3
			            WHEN 'Trash' THEN 4
			            ELSE 5 END`
		)
		.bind(accountId)
		.all();
	return result.results || [];
}

/**
 * Increment unread counter on a folder after a new inbound message arrives.
 */
export async function bumpFolderOnReceive(db, accountId, folder, ts) {
	await db
		.prepare(
			`UPDATE folders
			    SET total_count = total_count + 1,
			        unread_count = unread_count + 1,
			        last_message_at = COALESCE(?, last_message_at)
			  WHERE account_id = ? AND name = ?`
		)
		.bind(ts, accountId, folder)
		.run();
}

// --- messages -------------------------------------------------------------

// SQL fragments shared by the list and count paths. Starred must repeat the
// partial index's WHERE expression verbatim (idx_messages_flagged_page) or the
// planner falls back to scanning the account.
const FLAGGED_SQL = `instr(flags, '\\Flagged') > 0`;

/**
 * Encode / decode a keyset cursor: "<received_at>_<id>".
 */
export function encodeCursor(row) {
	return row ? `${row.received_at}_${row.id}` : '';
}

export function decodeCursor(value) {
	if (!value || typeof value !== 'string') return null;
	const sep = value.indexOf('_');
	if (sep <= 0) return null;
	const receivedAt = Number(value.slice(0, sep));
	const id = value.slice(sep + 1);
	if (!Number.isFinite(receivedAt) || !id || id.length > 64) return null;
	return { receivedAt, id };
}

/**
 * List messages in a folder, newest first (received_at DESC, id DESC).
 *
 * Paging, cheapest first:
 *   - opts.before: cursor of the last row on the previous page → next page.
 *   - opts.after:  cursor of the first row on the current page → previous page.
 *   - opts.offset: jump to an arbitrary page. Skipped rows are walked in the
 *     index only (rowid subquery), never fetched from the table.
 * Cursors keep the rows read equal to the page size however deep you page.
 */
export async function listMessages(db, accountId, folder, opts = {}) {
	const limit = Math.max(1, Math.min(Number(opts.limit) || 50, 500));
	const offset = Math.max(0, Number(opts.offset) || 0);
	const before = typeof opts.before === 'string' ? decodeCursor(opts.before) : opts.before || null;
	const after = typeof opts.after === 'string' ? decodeCursor(opts.after) : opts.after || null;

	const starred = folder === 'Starred';
	const where = starred
		? [`account_id = ?`, FLAGGED_SQL, `folder != 'Trash'`]
		: [`account_id = ?`, `folder = ?`];
	const bind = starred ? [accountId] : [accountId, folder];

	if (before) {
		where.push('(received_at, id) < (?, ?)');
		bind.push(before.receivedAt, before.id);
	} else if (after) {
		where.push('(received_at, id) > (?, ?)');
		bind.push(after.receivedAt, after.id);
	}

	if (after) {
		const result = await db
			.prepare(
				`SELECT * FROM messages WHERE ${where.join(' AND ')}
				  ORDER BY received_at ASC, id ASC LIMIT ?`
			)
			.bind(...bind, limit)
			.all();
		return (result.results || []).reverse();
	}

	if (before || offset === 0) {
		const result = await db
			.prepare(
				`SELECT * FROM messages WHERE ${where.join(' AND ')}
				  ORDER BY received_at DESC, id DESC LIMIT ?`
			)
			.bind(...bind, limit)
			.all();
		return result.results || [];
	}

	const result = await db
		.prepare(
			`SELECT * FROM messages
			  WHERE rowid IN (
			    SELECT rowid FROM messages WHERE ${where.join(' AND ')}
			     ORDER BY received_at DESC, id DESC LIMIT ? OFFSET ?
			  )
			  ORDER BY received_at DESC, id DESC`
		)
		.bind(...bind, limit, offset)
		.all();
	return result.results || [];
}

/**
 * Count messages in a folder using the exact same view filter as listMessages,
 * so pagination totals match what get listed. Read from folder_stats.
 */
export async function countMessagesInFolder(db, accountId, folder) {
	const row =
		folder === 'Starred'
			? await db
					.prepare(
						`SELECT COALESCE(SUM(flagged), 0) AS c FROM folder_stats
						  WHERE account_id = ? AND folder != 'Trash'`
					)
					.bind(accountId)
					.first()
			: await db
					.prepare('SELECT total AS c FROM folder_stats WHERE account_id = ? AND folder = ?')
					.bind(accountId, folder)
					.first();
	return Math.max(0, Number(row?.c || 0));
}

/**
 * Message count across all folders, from folder_stats.
 */
export async function countAccountMessages(db, accountId) {
	const row = await db
		.prepare('SELECT COALESCE(SUM(total), 0) AS c FROM folder_stats WHERE account_id = ?')
		.bind(accountId)
		.first();
	return Math.max(0, Number(row?.c || 0));
}

// Search terms shorter than this can't use the trigram index (FTS5 trigram
// needs 3+ characters); they fall back to a LIKE scan of the account.
const FTS_MIN_CHARS = 3;

export async function searchMessages(db, accountId, term, filters = {}, limit = 100) {
	const conditions = ['m.account_id = ?'];
	const values = [accountId];
	let from = 'messages m';

	if (!filters.includeTrash) conditions.push(`m.folder != 'Trash'`);
	const text = term ? String(term) : '';
	const useFts = !!text && [...text].length >= FTS_MIN_CHARS;
	if (useFts) {
		// Trigram phrase = case-insensitive substring match, like the LIKE below,
		// but answered from the index instead of reading every message.
		from = 'messages_fts f JOIN messages m ON m.id = f.msg_id';
		conditions.unshift('messages_fts MATCH ?');
		values.unshift(`"${text.replace(/"/g, '""')}"`);
	} else if (text) {
		const escaped = text.replace(/[\\%_]/g, (character) => `\\${character}`);
		const pattern = `%${escaped}%`;
		conditions.push(`(
			m.subject LIKE ? ESCAPE '\\' COLLATE NOCASE
			OR m.from_addr LIKE ? ESCAPE '\\' COLLATE NOCASE
			OR m.from_name LIKE ? ESCAPE '\\' COLLATE NOCASE
			OR m.to_addrs LIKE ? ESCAPE '\\' COLLATE NOCASE
			OR m.cc_addrs LIKE ? ESCAPE '\\' COLLATE NOCASE
			OR m.preview LIKE ? ESCAPE '\\' COLLATE NOCASE
		)`);
		values.push(pattern, pattern, pattern, pattern, pattern, pattern);
	}
	if (filters.folder) {
		conditions.push('m.folder = ?');
		values.push(filters.folder);
	}
	if (filters.status === 'read') conditions.push(`instr(m.flags, '\\Seen') > 0`);
	if (filters.status === 'unread') conditions.push(`instr(m.flags, '\\Seen') = 0`);
	if (filters.starred) conditions.push(`instr(m.flags, '\\Flagged') > 0`);
	if (filters.hasAttachments) conditions.push('m.has_attachments = 1');
	if (filters.fromDate) {
		conditions.push('m.received_at >= ?');
		values.push(filters.fromDate);
	}
	if (filters.toDate) {
		conditions.push('m.received_at <= ?');
		values.push(filters.toDate);
	}

	// With FTS, walk matches newest-stored first (FTS rowid follows insert
	// order) and stop at `limit`, instead of joining every match just to sort
	// by date. For a common word that is ~5x fewer rows read; the page is
	// then sorted by date as before. Only differs from a strict date sort
	// when a message's date is far older than when it was stored.
	const sql = useFts
		? `SELECT * FROM (
		     SELECT m.* FROM ${from}
		      WHERE ${conditions.join(' AND ')}
		      ORDER BY f.rowid DESC
		      LIMIT ?
		   ) ORDER BY received_at DESC, id DESC`
		: `SELECT m.* FROM ${from}
		    WHERE ${conditions.join(' AND ')}
		    ORDER BY m.received_at DESC, m.id DESC
		    LIMIT ?`;
	const result = await db.prepare(sql).bind(...values, limit).all();
	return result.results || [];
}

/**
 * Get a single message by id.
 */
export async function getMessage(db, accountId, id) {
	return db
		.prepare('SELECT * FROM messages WHERE account_id = ? AND id = ?')
		.bind(accountId, id)
		.first();
}

/**
 * Get a single message by its RFC 5322 Message-ID header (e.g. for threading).
 */
export async function getMessageByMessageId(db, accountId, messageId) {
	return db
		.prepare('SELECT * FROM messages WHERE account_id = ? AND message_id = ?')
		.bind(accountId, messageId)
		.first();
}

/**
 * Get a single draft (Drafts folder) by id.
 */
export async function getDraft(db, accountId, id) {
	return db
		.prepare('SELECT * FROM messages WHERE account_id = ? AND id = ? AND folder = ?')
		.bind(accountId, id, 'Drafts')
		.first();
}

/**
 * Insert or update an auto-saved draft. Message body lives in R2 (body_text_key);
 * this only manages the D1 row. `received_at` is bumped every save so the Drafts
 * list stays ordered by most-recently-edited. Returns the draft id.
 */
export async function upsertDraft(db, accountId, draft) {
	const now = Date.now();
	const id = draft.id || uuid();
	const existing = draft.id ? await getDraft(db, accountId, draft.id) : null;
	const toJson = JSON.stringify(draft.toAddrs || []);
	const ccJson = JSON.stringify(draft.ccAddrs || []);
	const preview = (draft.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
	if (existing) {
		await db
			.prepare(
				`UPDATE messages
				    SET folder = 'Drafts',
				        to_addrs = ?, cc_addrs = ?, subject = ?, preview = ?,
				        body_text_key = ?, size = ?, received_at = ?,
				        flags = ?
				  WHERE account_id = ? AND id = ?`
			)
			.bind(
				toJson,
				ccJson,
				draft.subject || '',
				preview,
				draft.bodyTextKey || null,
				draft.text?.length || 0,
				now,
				JSON.stringify(['\\Seen']),
				accountId,
				id
			)
			.run();
	} else {
		await insertMessage(db, {
			id,
			accountId,
			folder: 'Drafts',
			direction: 'outbound',
			messageId: null,
			inReplyTo: null,
			threadId: null,
			fromAddr: null,
			fromName: null,
			toAddrs: draft.toAddrs || [],
			ccAddrs: draft.ccAddrs || [],
			bccAddrs: [],
			subject: draft.subject || '',
			preview,
			bodyHtmlKey: null,
			bodyTextKey: draft.bodyTextKey || null,
			hasAttachments: 0,
			flags: ['\\Seen'],
			size: draft.text?.length || 0,
			receivedAt: now
		});
	}
	return id;
}

/**
 * Delete a single draft, returning its R2 body key (if any) so the caller can
 * purge the blob too.
 */
export async function deleteDraft(db, accountId, id) {
	const row = await getDraft(db, accountId, id);
	if (!row) return null;
	await db
		.prepare('DELETE FROM messages WHERE account_id = ? AND id = ?')
		.bind(accountId, id)
		.run();
	return row.body_text_key;
}

/**
 * Insert (or ignore) a message. Returns true if a row was inserted.
 */
export async function insertMessage(db, msg) {
	const now = Date.now();
	const result = await db
		.prepare(
			`INSERT OR IGNORE INTO messages (
				id, account_id, folder, direction,
				message_id, in_reply_to, thread_id,
				from_addr, from_name, to_addrs, cc_addrs, bcc_addrs,
				subject, preview, body_html_key, body_text_key,
				has_attachments, flags, size,
				received_at, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			msg.id ?? uuid(),
			msg.accountId,
			msg.folder,
			msg.direction,
			msg.messageId ?? null,
			msg.inReplyTo ?? null,
			msg.threadId ?? null,
			msg.fromAddr ?? null,
			msg.fromName ?? null,
			JSON.stringify(msg.toAddrs ?? []),
			JSON.stringify(msg.ccAddrs ?? []),
			msg.direction === 'outbound' ? JSON.stringify(msg.bccAddrs ?? []) : null,
			msg.subject ?? '',
			msg.preview ?? '',
			msg.bodyHtmlKey ?? null,
			msg.bodyTextKey ?? null,
			msg.hasAttachments ? 1 : 0,
			JSON.stringify(msg.flags ?? []),
			msg.size ?? 0,
			msg.receivedAt ?? now,
			now
		)
		.run();
	return result.meta?.changes > 0;
}

/**
 * Replace the flags array for a message.
 */
export async function updateFlags(db, accountId, id, flags) {
	await db
		.prepare('UPDATE messages SET flags = ? WHERE account_id = ? AND id = ?')
		.bind(JSON.stringify(flags), accountId, id)
		.run();
}

/**
 * Move a message to a different folder (e.g. archive, trash, starred).
 */
export async function moveMessage(db, accountId, id, folder) {
	await db
		.prepare('UPDATE messages SET folder = ? WHERE account_id = ? AND id = ?')
		.bind(folder, accountId, id)
		.run();
}

/**
 * Delete a message entirely.
 */
export async function deleteMessage(db, accountId, id) {
	await db
		.prepare('DELETE FROM messages WHERE account_id = ? AND id = ?')
		.bind(accountId, id)
		.run();
}

/**
 * Mark all messages in a folder as read.
 */
export async function markAllRead(db, accountId, folder) {
	const newFlags = JSON.stringify(['\\Seen']);
	await db
		.prepare(
			`UPDATE messages
			    SET flags = ?
			  WHERE account_id = ? AND folder = ?
			    AND instr(flags, '\\Seen') = 0`
		)
		.bind(newFlags, accountId, folder)
		.run();
	await db
		.prepare('UPDATE folders SET unread_count = 0 WHERE account_id = ? AND name = ?')
		.bind(accountId, folder)
		.run();
}

export async function listTrashStorageKeys(db, accountId) {
	const result = await db
		.prepare(
			`SELECT body_html_key AS storage_key FROM messages
			  WHERE account_id = ? AND folder = 'Trash' AND body_html_key IS NOT NULL
			 UNION ALL
			 SELECT body_text_key AS storage_key FROM messages
			  WHERE account_id = ? AND folder = 'Trash' AND body_text_key IS NOT NULL
			 UNION ALL
			 SELECT a.r2_key AS storage_key FROM attachments a
			 JOIN messages m ON m.id = a.message_id AND m.account_id = a.account_id
			  WHERE m.account_id = ? AND m.folder = 'Trash'`
		)
		.bind(accountId, accountId, accountId)
		.all();
	return (result.results || []).map((row) => row.storage_key).filter(Boolean);
}

export async function emptyTrash(db, accountId) {
	const messages = await db
		.prepare(`SELECT id FROM messages WHERE account_id = ? AND folder = 'Trash'`)
		.bind(accountId)
		.all();
	const ids = (messages.results || []).map((message) => message.id);
	if (!ids.length) return 0;

	await db.batch([
		db.prepare(
			`DELETE FROM attachments
			  WHERE account_id = ?
			    AND message_id IN (SELECT id FROM messages WHERE account_id = ? AND folder = 'Trash')`
		).bind(accountId, accountId),
		db.prepare(`DELETE FROM messages WHERE account_id = ? AND folder = 'Trash'`).bind(accountId),
		db.prepare(
			`UPDATE folders SET unread_count = 0, total_count = 0, last_message_at = NULL
			  WHERE account_id = ? AND name = 'Trash'`
		).bind(accountId)
	]);
	return ids.length;
}

/**
 * Delete trash messages older than `cutoff` for every account. Used by the
 * cron maintenance job. Returns the total number of messages purged.
 */
export async function deleteTrashOlderThan(db, cutoff) {
	const before = await db
		.prepare(
			`SELECT account_id, id FROM messages WHERE folder = 'Trash' AND received_at < ?`
		)
		.bind(cutoff)
		.all();
	const rows = before.results || [];
	if (!rows.length) return 0;

	// Group by account so per-folder counters can be updated in one batch.
	const byAccount = new Map();
	for (const row of rows) {
		if (!byAccount.has(row.account_id)) byAccount.set(row.account_id, []);
		byAccount.get(row.account_id).push(row.id);
	}

	const ids = rows.map((row) => row.id);
	// D1 caps a statement at 100 bound parameters, so delete in chunks.
	const CHUNK = 90;
	const statements = [];
	for (let i = 0; i < ids.length; i += CHUNK) {
		const chunk = ids.slice(i, i + CHUNK);
		const placeholders = chunk.map(() => '?').join(',');
		statements.push(
			db.prepare(`DELETE FROM attachments WHERE message_id IN (${placeholders})`).bind(...chunk),
			db.prepare(`DELETE FROM messages WHERE id IN (${placeholders})`).bind(...chunk)
		);
	}
	await db.batch(statements);

	for (const [accountId] of byAccount) {
		await db
			.prepare(
				`UPDATE folders
				    SET total_count = (SELECT COUNT(*) FROM messages WHERE account_id = ? AND folder = 'Trash'),
				        last_message_at = (SELECT MAX(received_at) FROM messages WHERE account_id = ? AND folder = 'Trash')
				  WHERE account_id = ? AND name = 'Trash'`
			)
			.bind(accountId, accountId, accountId)
			.run();
		// Counter cache will be reconciled by the caller.
	}
	return ids.length;
}

/**
 * Rebuild folder_stats / attachment_stats from the raw rows. The triggers in
 * migrations/0009_query_cost.sql keep them exact; the nightly cron runs this
 * as a safety net (one full read of messages + attachments per day). Runs as
 * one batch, so readers never see a half-built table.
 */
export async function rebuildStats(db) {
	await db.batch([
		db.prepare('DELETE FROM folder_stats'),
		db.prepare(
			`INSERT INTO folder_stats (account_id, folder, total, unseen, flagged, with_attachments, size_bytes)
			 SELECT account_id, folder, COUNT(*),
			        SUM(instr(flags, '\\Seen') = 0),
			        SUM(instr(flags, '\\Flagged') > 0),
			        SUM(has_attachments != 0),
			        COALESCE(SUM(size), 0)
			   FROM messages
			  GROUP BY account_id, folder`
		),
		db.prepare('DELETE FROM attachment_stats'),
		db.prepare(
			`INSERT INTO attachment_stats (account_id, total, size_bytes)
			 SELECT account_id, COUNT(*), COALESCE(SUM(size), 0)
			   FROM attachments
			  GROUP BY account_id`
		)
	]);
}

// --- attachments ----------------------------------------------------------

export async function insertAttachment(db, att) {
	await db
		.prepare(
			`INSERT INTO attachments (
				id, account_id, message_id,
				filename, mime_type, size, content_id, r2_key
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			att.id ?? uuid(),
			att.accountId,
			att.messageId,
			att.filename ?? null,
			att.mimeType ?? null,
			att.size ?? 0,
			att.contentId ?? null,
			att.r2Key
		)
		.run();
}

export async function getAttachment(db, accountId, messageId, attachmentId) {
	return db
		.prepare(
			`SELECT a.* FROM attachments a
			 JOIN messages m ON m.id = a.message_id AND m.account_id = a.account_id
			 WHERE a.account_id = ? AND a.message_id = ? AND a.id = ?`
		)
		.bind(accountId, messageId, attachmentId)
		.first();
}

export async function listAttachments(db, accountId, messageId) {
	const result = await db
		.prepare(
			'SELECT * FROM attachments WHERE account_id = ? AND message_id = ? ORDER BY filename'
		)
		.bind(accountId, messageId)
		.all();
	return result.results || [];
}

// --- invite codes ---------------------------------------------------------

export async function findInviteByHash(db, codeHash) {
	return db
		.prepare('SELECT * FROM invite_codes WHERE code_hash = ?')
		.bind(codeHash)
		.first();
}

export async function consumeInvite(db, codeHash, accountId) {
	const now = Date.now();
	await db
		.prepare(
			`UPDATE invite_codes
			    SET consumed_at = ?, consumed_by = ?
			  WHERE code_hash = ? AND consumed_at IS NULL`
		)
		.bind(now, accountId, codeHash)
		.run();
}

export async function listInvites(db) {
	const result = await db
		.prepare(
			`SELECT i.*,
			        creator.email AS created_by_email,
			        consumer.email AS consumed_by_email
			   FROM invite_codes i
			   LEFT JOIN accounts creator ON creator.id = i.created_by
			   LEFT JOIN accounts consumer ON consumer.id = i.consumed_by
			  ORDER BY i.created_at DESC`
		)
		.all();
	return result.results || [];
}

export async function deleteInvite(db, codeHash) {
	return db.prepare('DELETE FROM invite_codes WHERE code_hash = ?').bind(codeHash).run();
}

// --- audit log --------------------------------------------------------------

/**
 * Paginated, filterable audit log listing for the admin UI.
 * @param {D1Database} db
 * @param {{ event?: string, accountId?: string, limit?: number, offset?: number }} [opts]
 */
export async function listAuditLog(db, opts = {}) {
	const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
	const offset = Math.max(Number(opts.offset) || 0, 0);
	const conditions = [];
	const values = [];
	if (opts.event) {
		conditions.push('event = ?');
		values.push(opts.event);
	}
	if (opts.accountId) {
		conditions.push('(account_id = ? OR target_account_id = ?)');
		values.push(opts.accountId, opts.accountId);
	}
	const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
	const result = await db
		.prepare(
			`SELECT * FROM audit_log ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
		)
		.bind(...values, limit, offset)
		.all();
	return result.results || [];
}

export async function countAuditLog(db, opts = {}) {
	const conditions = [];
	const values = [];
	if (opts.event) {
		conditions.push('event = ?');
		values.push(opts.event);
	}
	if (opts.accountId) {
		conditions.push('(account_id = ? OR target_account_id = ?)');
		values.push(opts.accountId, opts.accountId);
	}
	const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
	const row = await db
		.prepare(`SELECT COUNT(*) AS c FROM audit_log ${where}`)
		.bind(...values)
		.first();
	return Number(row?.c || 0);
}

/** Distinct event names currently present, for the admin filter dropdown. */
export async function listAuditEventTypes(db) {
	const result = await db
		.prepare('SELECT DISTINCT event FROM audit_log ORDER BY event ASC')
		.all();
	return (result.results || []).map((row) => row.event);
}
