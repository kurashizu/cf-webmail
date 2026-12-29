// Long-lived API keys for third-party scripts (migration 0010). A key does not
// expire; it works until its owner revokes it. Only administrator accounts can
// hold keys, and a demoted account's keys stop working. A key can only reach the routes
// listed in ROUTE_SCOPES, never admin, invite, settings or key management.
import type { D1Database, KVNamespace } from '@cloudflare/workers-types';
import { randomToken, sha256Hex } from '$lib/server/oauth/store';

export const API_KEY_PREFIX = 'krsz_';
export const API_SCOPES = ['mail.insert', 'mail.read', 'mail.send', 'mail.modify'] as const;
export type ApiScope = (typeof API_SCOPES)[number];
export const MAX_KEYS_PER_ACCOUNT = 10;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/** `METHOD route.id` → scope needed. Anything missing is refused (deny by default). */
const ROUTE_SCOPES: Record<string, ApiScope> = {
	'POST /api/messages': 'mail.insert',
	'POST /api/messages/send': 'mail.send',
	'GET /api/inbox': 'mail.read',
	'GET /api/storage': 'mail.read',
	'GET /api/messages/[id]/body': 'mail.read',
	'GET /api/messages/[id]/attachments/[aid]': 'mail.read',
	'GET /api/messages/draft': 'mail.read',
	'PUT /api/messages/draft': 'mail.modify',
	'DELETE /api/messages/draft': 'mail.modify',
	'POST /api/messages/[id]/body': 'mail.modify',
	'POST /api/messages/[id]/read': 'mail.modify',
	'DELETE /api/messages/[id]/read': 'mail.modify',
	'POST /api/messages/[id]/star': 'mail.modify',
	'POST /api/messages/[id]/move': 'mail.modify',
	'POST /api/messages/bulk': 'mail.modify'
};

export function scopeFor(method: string, routeId: string | null): ApiScope | null {
	return ROUTE_SCOPES[`${method} ${routeId}`] ?? null;
}

export interface ApiKeySummary {
	id: string;
	name: string;
	hint: string;
	scopes: string;
	created_at: number;
	last_used_at: number | null;
}

export async function listApiKeys(db: D1Database, accountId: string): Promise<ApiKeySummary[]> {
	const result = await db
		.prepare(
			`SELECT id, name, hint, scopes, created_at, last_used_at FROM api_keys
			  WHERE account_id = ? ORDER BY created_at DESC`
		)
		.bind(accountId)
		.all<ApiKeySummary>();
	return result.results || [];
}

export async function createApiKey(
	db: D1Database,
	accountId: string,
	name: string,
	scopes: ApiScope[]
): Promise<{ id: string; key: string }> {
	const id = crypto.randomUUID();
	const key = API_KEY_PREFIX + randomToken(32);
	await db
		.prepare(
			`INSERT INTO api_keys (id, account_id, name, key_hash, hint, scopes, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(id, accountId, name, await sha256Hex(key), key.slice(-4), scopes.join(' '), Date.now())
		.run();
	return { id, key };
}

export async function revokeApiKey(db: D1Database, accountId: string, id: string): Promise<boolean> {
	const result = await db
		.prepare('DELETE FROM api_keys WHERE id = ? AND account_id = ?')
		.bind(id, accountId)
		.run();
	return (result.meta?.changes ?? 0) > 0;
}

export interface ApiKeyUser {
	keyId: string;
	accountId: string;
	email: string;
	scopes: string[];
	stale: boolean;
}

/** Resolve a presented key. Throws if D1 or KV cannot be read, so callers fail closed. */
export async function findApiKeyUser(
	db: D1Database,
	kv: KVNamespace,
	key: string
): Promise<ApiKeyUser | null> {
	const row = await db
		.prepare(
			`SELECT k.id, k.account_id, k.scopes, k.last_used_at, a.email, a.role
			   FROM api_keys k JOIN accounts a ON a.id = k.account_id
			  WHERE k.key_hash = ?`
		)
		.bind(await sha256Hex(key))
		.first<{ id: string; account_id: string; scopes: string; last_used_at: number | null; email: string; role: string }>();
	if (!row || row.role !== 'admin') return null;
	// Disabled accounts keep their keys (disabling is reversible) but cannot use them.
	if ((await kv.get(`disabled:${row.account_id}`)) === '1') return null;
	return {
		keyId: row.id,
		accountId: row.account_id,
		email: row.email,
		scopes: row.scopes.split(' '),
		stale: !row.last_used_at || Date.now() - row.last_used_at > TOUCH_INTERVAL_MS
	};
}

export function touchApiKey(db: D1Database, keyId: string) {
	return db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').bind(Date.now(), keyId).run();
}
