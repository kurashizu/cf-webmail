// JWT signing/verification + D1-backed multi-device session store.
// Uses the `jose` library (Edge-runtime compatible).
//
// Each login gets its own session id (`sid`), embedded in the JWT, and one
// row in the D1 `sessions` table (migration 0008). The JWT proves who the
// caller is; the row is what makes the session revocable (sign out one
// device, sign out everywhere, admin disable). Capped at MAX_SESSIONS per
// account; logging in past the cap evicts the least-recently-seen session.
//
// Sessions slide: the row's idle expiry moves forward with activity (at
// most one UPDATE per LAST_SEEN_THROTTLE_MS), and the JWT + cookie are
// re-issued once they are older than RENEW_AFTER_SECONDS, so an active
// device stays signed in and an idle one expires after SESSION_TTL_SECONDS.
//
// History: sessions used to be one JSON array per account in KV, rewritten
// by every device. KV's per-key write limit and eventual consistency meant
// devices overwrote each other's entries and a rate-limited lastSeen write
// signed the request out. Old KV sessions are migrated on first use
// (`loadSession`'s legacy fallback), so the switch signs nobody out.

import { SignJWT, jwtVerify } from 'jose';

const ISSUER = 'cf-webmail';
const AUDIENCE = 'cf-webmail';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days idle
export const RENEW_AFTER_SECONDS = 60 * 60 * 24; // re-issue JWT/cookie daily
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;
const MAX_SESSIONS = 20;

function secretKey(secret) {
	return new TextEncoder().encode(secret);
}

function newSessionId() {
	return crypto.randomUUID();
}

/**
 * Sign a session JWT. Generates a fresh session id unless one is passed in
 * (re-signing the same device's session, e.g. sliding renewal).
 * @param {{ accountId: string, email: string, role?: string, sid?: string }} payload
 * @param {string} secret
 * @returns {Promise<{ token: string, sid: string }>}
 */
export async function signSession(payload, secret) {
	const sid = payload.sid || newSessionId();
	const token = await new SignJWT({
		accountId: payload.accountId,
		email: payload.email,
		role: payload.role || 'user',
		sid
	})
		.setProtectedHeader({ alg: 'HS256' })
		.setIssuer(ISSUER)
		.setAudience(AUDIENCE)
		.setIssuedAt()
		.setExpirationTime(`${SESSION_TTL_SECONDS}s`)
		.sign(secretKey(secret));
	return { token, sid };
}

/**
 * Verify and decode a session JWT. Throws if the signature, issuer,
 * audience or expiry is invalid.
 * @param {string} token
 * @param {string} secret
 */
export async function verifySession(token, secret) {
	const { payload } = await jwtVerify(token, secretKey(secret), {
		issuer: ISSUER,
		audience: AUDIENCE
	});

	if (typeof payload.accountId !== 'string' || typeof payload.email !== 'string') {
		throw new Error('Invalid payload');
	}
	return {
		accountId: payload.accountId,
		email: payload.email,
		role: typeof payload.role === 'string' ? payload.role : 'user',
		sid: typeof payload.sid === 'string' ? payload.sid : null,
		iat: typeof payload.iat === 'number' ? payload.iat : 0
	};
}

/**
 * True once a token is old enough that the caller should re-issue it.
 * @param {number} iat
 */
export function shouldRenew(iat) {
	return Math.floor(Date.now() / 1000) - Number(iat || 0) > RENEW_AFTER_SECONDS;
}

/**
 * Set the session cookie. One place for the cookie options so login,
 * register, password change and renewal can't drift apart.
 * @param {{ set: (name: string, value: string, opts: any) => void }} cookies
 * @param {string} token
 * @param {URL} url
 */
export function setSessionCookie(cookies, token, url) {
	cookies.set('session', token, {
		path: '/',
		httpOnly: true,
		secure: url.protocol === 'https:',
		sameSite: 'lax',
		maxAge: SESSION_TTL_SECONDS
	});
}

/**
 * Register a new session for a device, evicting the least-recently-seen
 * sessions if the account is over MAX_SESSIONS.
 * @param {D1Database} db
 * @param {string} accountId
 * @param {string} sid
 * @param {string|null} [userAgent]
 */
export async function registerSession(db, accountId, sid, userAgent) {
	const now = Date.now();
	await db.batch([
		db
			.prepare(
				`INSERT OR REPLACE INTO sessions (sid, account_id, user_agent, created_at, last_seen, expires_at)
				 VALUES (?, ?, ?, ?, ?, ?)`
			)
			.bind(sid, accountId, truncateUserAgent(userAgent), now, now, now + SESSION_TTL_SECONDS * 1000),
		db
			.prepare(
				`DELETE FROM sessions
				  WHERE account_id = ?
				    AND sid NOT IN (
				      SELECT sid FROM sessions WHERE account_id = ?
				       ORDER BY last_seen DESC LIMIT ?
				    )`
			)
			.bind(accountId, accountId, MAX_SESSIONS)
	]);
}

/**
 * Look up the active session row for (accountId, sid). Returns null when the
 * session was revoked or has expired. D1 errors propagate: the caller must
 * tell "signed out" apart from "database briefly unavailable".
 *
 * `legacy` enables the one-time migration of a session that still lives in
 * the old KV list: if the row is missing but the KV list has a matching
 * (sid, token), the row is created and the session stays valid.
 *
 * @param {D1Database} db
 * @param {string} accountId
 * @param {string} sid
 * @param {{ kv?: { get(key: string): Promise<string | null> }, token?: string, userAgent?: string|null }} [legacy]
 * @returns {Promise<{ sid: string, account_id: string, last_seen: number, expires_at: number } | null>}
 */
export async function loadSession(db, accountId, sid, legacy) {
	const now = Date.now();
	/** @type {any} */
	const row = await db
		.prepare('SELECT sid, account_id, last_seen, expires_at FROM sessions WHERE sid = ? AND account_id = ?')
		.bind(sid, accountId)
		.first();
	if (row) return Number(row.expires_at) > now ? row : null;

	if (!legacy?.kv || !legacy.token) return null;
	let list;
	try {
		const raw = await legacy.kv.get(`sessions:${accountId}`);
		list = raw ? JSON.parse(raw) : [];
	} catch {
		return null;
	}
	const entry = Array.isArray(list) ? list.find((s) => s && s.sid === sid) : null;
	if (!entry || entry.token !== legacy.token) return null;

	const createdAt = Number(entry.createdAt) || now;
	const expiresAt = now + SESSION_TTL_SECONDS * 1000;
	await db
		.prepare(
			`INSERT OR IGNORE INTO sessions (sid, account_id, user_agent, created_at, last_seen, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.bind(sid, accountId, truncateUserAgent(entry.userAgent || legacy.userAgent), createdAt, now, expiresAt)
		.run();
	return { sid, account_id: accountId, last_seen: now, expires_at: expiresAt };
}

/**
 * Whether a loaded session's lastSeen is stale enough to bump.
 * @param {{ last_seen: number } | null} row
 */
export function needsTouch(row) {
	return Date.now() - Number(row?.last_seen || 0) > LAST_SEEN_THROTTLE_MS;
}

/**
 * Bump lastSeen and slide the idle expiry. Meant to run off the response
 * path (ctx.waitUntil); a failure only costs LRU precision, never the
 * session itself.
 * @param {D1Database} db
 * @param {string} sid
 */
export async function touchSession(db, sid) {
	const now = Date.now();
	await db
		.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE sid = ?')
		.bind(now, now + SESSION_TTL_SECONDS * 1000, sid)
		.run();
}

/**
 * Sign out one device (the one holding `sid`), leaving other devices' active
 * sessions untouched.
 * @param {D1Database} db
 * @param {string} accountId
 * @param {string} sid
 */
export async function destroySession(db, accountId, sid) {
	await db.prepare('DELETE FROM sessions WHERE sid = ? AND account_id = ?').bind(sid, accountId).run();
}

/**
 * Sign out every device for this account (password change, admin disable,
 * role change, delete). Also revokes every OAuth grant (MCP clients), and
 * clears the legacy KV list so the lazy migration can't revive old sessions.
 * @param {D1Database} db
 * @param {string} accountId
 * @param {{ delete(key: string): Promise<void> }} [kv]
 */
export async function destroyAllSessions(db, accountId, kv) {
	await db.batch([
		db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM oauth_tokens WHERE account_id = ?').bind(accountId),
		db.prepare('DELETE FROM oauth_codes WHERE account_id = ?').bind(accountId)
	]);
	if (kv) {
		try {
			await kv.delete(`sessions:${accountId}`);
		} catch (err) {
			console.warn('[session] legacy KV cleanup failed', err);
		}
	}
}

/**
 * List active sessions for an account (for a "manage devices" UI).
 * @param {D1Database} db
 * @param {string} accountId
 */
export async function listSessions(db, accountId) {
	const result = await db
		.prepare(
			`SELECT sid, last_seen, created_at, user_agent FROM sessions
			  WHERE account_id = ? AND expires_at > ?
			  ORDER BY last_seen DESC`
		)
		.bind(accountId, Date.now())
		.all();
	return (result.results || []).map((/** @type {any} */ s) => ({
		sid: s.sid,
		lastSeen: s.last_seen,
		createdAt: s.created_at,
		userAgent: s.user_agent || null
	}));
}

/**
 * Cheap existence check for the admin users list — whether this account has
 * any device currently signed in.
 * @param {D1Database} db
 * @param {string} accountId
 */
export async function hasActiveSessions(db, accountId) {
	const row = await db
		.prepare('SELECT 1 AS one FROM sessions WHERE account_id = ? AND expires_at > ? LIMIT 1')
		.bind(accountId, Date.now())
		.first();
	return !!row;
}

/** @param {string|null|undefined} ua */
function truncateUserAgent(ua) {
	if (!ua) return null;
	const s = String(ua);
	return s.length > 512 ? s.slice(0, 512) : s;
}
