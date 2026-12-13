// Background maintenance — invoked from the Worker's `scheduled` handler.
// Responsibilities:
//   1. Empty Trash older than TRASH_RETENTION_MS (default 30 days).
//   2. Reconcile per-account cached storage usage with reality.

import {
	listAccountIds,
	deleteTrashOlderThan,
	rebuildStats
} from '../db/queries.js';
import { reconcileStorageUsed } from '../db/storage.js';

export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const R2_DELETE_BATCH_SIZE = 1000;

export async function runMaintenance(env, ctx) {
	const start = Date.now();
	console.info('[cron] maintenance start');

	const result = {
		trashEmptied: 0,
		accountsReconciled: 0,
		storageWrites: 0,
		auditLogPurged: 0,
		authRowsPurged: 0,
		durationMs: 0
	};

	try {
		// --- 1. Trash auto-cleanup ----------------------------------------
		const trashKeys = await collectExpiredTrashKeys(env);
		if (trashKeys.length && env.MAIL) {
			for (let i = 0; i < trashKeys.length; i += R2_DELETE_BATCH_SIZE) {
				await env.MAIL.delete(trashKeys.slice(i, i + R2_DELETE_BATCH_SIZE));
			}
		}
		const removed = await deleteTrashOlderThan(env.DB, Date.now() - TRASH_RETENTION_MS);
		result.trashEmptied = removed;

		// --- 2. Storage usage reconciliation -------------------------------
		// Re-derive the trigger-maintained counters from the raw rows first
		// (safety net, once a day), then reconcile each account against them.
		try {
			await rebuildStats(env.DB);
		} catch (err) {
			console.warn('[cron] stats rebuild failed', err);
		}
		const accountIds = await listAccountIds(env.DB);
		for (const accountId of accountIds) {
			try {
				const { updated } = await reconcileStorageUsed(env.DB, accountId);
				result.accountsReconciled += 1;
				if (updated) result.storageWrites += 1;
			} catch (err) {
				console.warn('[cron] reconcile failed for account', accountId, err);
			}
		}

		// --- 3. Audit log retention -----------------------------------------
		const auditCutoff = Date.now() - AUDIT_RETENTION_MS;
		const auditDeleted = await env.DB
			.prepare('DELETE FROM audit_log WHERE created_at < ?')
			.bind(auditCutoff)
			.run();
		result.auditLogPurged = Number(auditDeleted.meta?.changes || 0);

		// --- 4. Expired sessions / OAuth state ------------------------------
		// Inline SQL (not an import from auth/session.js) — see AGENTS.md's
		// plain-JS boundary: this module is loaded outside the Vite graph.
		const now = Date.now();
		const purged = await env.DB.batch([
			env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
			env.DB.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').bind(now),
			env.DB.prepare('DELETE FROM oauth_tokens WHERE expires_at < ?').bind(now),
			// Registered by a client but never approved by anyone within a day.
			env.DB.prepare('DELETE FROM oauth_clients WHERE last_used_at IS NULL AND created_at < ?').bind(now - 24 * 60 * 60 * 1000)
		]);
		result.authRowsPurged = purged.reduce((n, r) => n + Number(r.meta?.changes || 0), 0);
	} catch (err) {
		console.error('[cron] maintenance failed', err);
	}

	result.durationMs = Date.now() - start;
	console.info('[cron] maintenance done', result);
	return result;
}

/**
 * Gather all R2 keys for trash messages that have aged past the retention window.
 * We read these before deletion so we can purge the blobs.
 */
async function collectExpiredTrashKeys(env) {
	const db = env.DB;
	const cutoff = Date.now() - TRASH_RETENTION_MS;
	const result = await db
		.prepare(
			`SELECT body_html_key AS storage_key FROM messages
			  WHERE folder = 'Trash' AND received_at < ? AND body_html_key IS NOT NULL
			 UNION ALL
			 SELECT body_text_key AS storage_key FROM messages
			  WHERE folder = 'Trash' AND received_at < ? AND body_text_key IS NOT NULL
			 UNION ALL
			 SELECT a.r2_key AS storage_key FROM attachments a
			 JOIN messages m ON m.id = a.message_id AND m.account_id = a.account_id
			  WHERE m.folder = 'Trash' AND m.received_at < ?`
		)
		.bind(cutoff, cutoff, cutoff)
		.all();
	return (result.results || []).map((row) => row.storage_key).filter(Boolean);
}