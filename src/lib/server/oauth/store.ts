// OAuth 2.1 authorization-server state for the /mcp endpoint, kept in D1
// (migration 0008). Every secret (client secret, auth code, access and
// refresh token) is stored only as a SHA-256 hash; the plaintext is handed
// out once and never persisted.

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days, rotated on use
export const AUTH_CODE_TTL_SECONDS = 5 * 60;

/** Scopes a client can be granted, with the consent-page message key. */
export const SCOPES = {
	'mail.read': 'oauth.scopeRead',
	'mail.modify': 'oauth.scopeModify'
} as const;
export type Scope = keyof typeof SCOPES;
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[];

export interface OAuthClient {
	client_id: string;
	client_secret_hash: string | null;
	client_name: string | null;
	redirect_uris: string[];
	token_endpoint_auth_method: 'none' | 'client_secret_post' | 'client_secret_basic';
	created_at: number;
}

export interface TokenRow {
	token_hash: string;
	kind: 'access' | 'refresh';
	client_id: string;
	account_id: string;
	scope: string;
	resource: string | null;
	created_at: number;
	expires_at: number;
}

export interface CodeRow {
	client_id: string;
	account_id: string;
	redirect_uri: string;
	code_challenge: string;
	scope: string;
	resource: string | null;
	expires_at: number;
}

// --- crypto helpers --------------------------------------------------------

export function base64url(bytes: Uint8Array): string {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(bytes = 32): string {
	return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256Hex(s: string): Promise<string> {
	const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
	return Array.from(new Uint8Array(buf))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/** PKCE S256: BASE64URL(SHA256(ASCII(code_verifier))) */
export async function pkceChallenge(verifier: string): Promise<string> {
	const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	return base64url(new Uint8Array(buf));
}

export function timingSafeEqualStr(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

// --- scopes ------------------------------------------------------------------

/**
 * Normalize a requested scope string. Unknown scopes are dropped; a missing
 * scope means "everything this server offers" (the consent page lists it).
 */
export function normalizeScope(requested: string | null | undefined): string {
	if (!requested || !requested.trim()) return ALL_SCOPES.join(' ');
	const wanted = requested.split(/\s+/).filter((s): s is Scope => s in SCOPES);
	return ALL_SCOPES.filter((s) => wanted.includes(s)).join(' ');
}

export function hasScope(scope: string, needed: Scope): boolean {
	return scope.split(/\s+/).includes(needed);
}

// --- clients -----------------------------------------------------------------

export async function registerClient(
	db: D1Database,
	input: { clientName: string | null; redirectUris: string[]; authMethod: OAuthClient['token_endpoint_auth_method'] }
): Promise<{ client: OAuthClient; clientSecret: string | null }> {
	const clientId = randomToken(18);
	const clientSecret = input.authMethod === 'none' ? null : randomToken(32);
	const now = Date.now();
	await db
		.prepare(
			`INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, token_endpoint_auth_method, created_at)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.bind(
			clientId,
			clientSecret ? await sha256Hex(clientSecret) : null,
			input.clientName,
			JSON.stringify(input.redirectUris),
			input.authMethod,
			now
		)
		.run();
	return {
		client: {
			client_id: clientId,
			client_secret_hash: null,
			client_name: input.clientName,
			redirect_uris: input.redirectUris,
			token_endpoint_auth_method: input.authMethod,
			created_at: now
		},
		clientSecret
	};
}

export async function getClient(db: D1Database, clientId: string): Promise<OAuthClient | null> {
	if (!clientId || clientId.length > 128) return null;
	const row = await db
		.prepare('SELECT * FROM oauth_clients WHERE client_id = ?')
		.bind(clientId)
		.first<Record<string, unknown>>();
	if (!row) return null;
	let uris: string[] = [];
	try {
		const parsed = JSON.parse(String(row.redirect_uris || '[]'));
		if (Array.isArray(parsed)) uris = parsed.map(String);
	} catch {
		uris = [];
	}
	return {
		client_id: String(row.client_id),
		client_secret_hash: row.client_secret_hash ? String(row.client_secret_hash) : null,
		client_name: row.client_name ? String(row.client_name) : null,
		redirect_uris: uris,
		token_endpoint_auth_method: (String(row.token_endpoint_auth_method || 'none') as OAuthClient['token_endpoint_auth_method']),
		created_at: Number(row.created_at)
	};
}

export async function markClientUsed(db: D1Database, clientId: string): Promise<void> {
	await db.prepare('UPDATE oauth_clients SET last_used_at = ? WHERE client_id = ?').bind(Date.now(), clientId).run();
}

/** Check a confidential client's secret. Public clients pass with no secret. */
export async function authenticateClient(client: OAuthClient, secret: string | null): Promise<boolean> {
	if (client.token_endpoint_auth_method === 'none' || !client.client_secret_hash) return true;
	if (!secret) return false;
	return timingSafeEqualStr(await sha256Hex(secret), client.client_secret_hash);
}

// --- authorization codes -----------------------------------------------------

export async function createAuthCode(
	db: D1Database,
	input: Omit<CodeRow, 'expires_at'>
): Promise<string> {
	const code = randomToken(32);
	await db
		.prepare(
			`INSERT INTO oauth_codes (code_hash, client_id, account_id, redirect_uri, code_challenge, scope, resource, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.bind(
			await sha256Hex(code),
			input.client_id,
			input.account_id,
			input.redirect_uri,
			input.code_challenge,
			input.scope,
			input.resource,
			Date.now() + AUTH_CODE_TTL_SECONDS * 1000
		)
		.run();
	return code;
}

/** Single use: the row is deleted in the same statement that reads it. */
export async function consumeAuthCode(db: D1Database, code: string): Promise<CodeRow | null> {
	if (!code || code.length > 256) return null;
	const row = await db
		.prepare('DELETE FROM oauth_codes WHERE code_hash = ? RETURNING *')
		.bind(await sha256Hex(code))
		.first<CodeRow>();
	if (!row || Number(row.expires_at) < Date.now()) return null;
	return row;
}

// --- tokens ------------------------------------------------------------------

export interface IssuedTokens {
	access_token: string;
	token_type: 'Bearer';
	expires_in: number;
	refresh_token: string;
	scope: string;
}

export async function issueTokens(
	db: D1Database,
	grant: { clientId: string; accountId: string; scope: string; resource: string | null }
): Promise<IssuedTokens> {
	const access = randomToken(32);
	const refresh = randomToken(32);
	const now = Date.now();
	const insert = db.prepare(
		`INSERT INTO oauth_tokens (token_hash, kind, client_id, account_id, scope, resource, created_at, expires_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
	);
	await db.batch([
		insert.bind(await sha256Hex(access), 'access', grant.clientId, grant.accountId, grant.scope, grant.resource, now, now + ACCESS_TOKEN_TTL_SECONDS * 1000),
		insert.bind(await sha256Hex(refresh), 'refresh', grant.clientId, grant.accountId, grant.scope, grant.resource, now, now + REFRESH_TOKEN_TTL_SECONDS * 1000)
	]);
	return {
		access_token: access,
		token_type: 'Bearer',
		expires_in: ACCESS_TOKEN_TTL_SECONDS,
		refresh_token: refresh,
		scope: grant.scope
	};
}

/** Refresh-token rotation: the presented token is deleted as it is read. */
export async function consumeRefreshToken(db: D1Database, token: string): Promise<TokenRow | null> {
	if (!token || token.length > 256) return null;
	const row = await db
		.prepare("DELETE FROM oauth_tokens WHERE token_hash = ? AND kind = 'refresh' RETURNING *")
		.bind(await sha256Hex(token))
		.first<TokenRow>();
	if (!row || Number(row.expires_at) < Date.now()) return null;
	return row;
}

export async function verifyAccessToken(db: D1Database, token: string): Promise<TokenRow | null> {
	if (!token || token.length > 256) return null;
	const row = await db
		.prepare("SELECT * FROM oauth_tokens WHERE token_hash = ? AND kind = 'access'")
		.bind(await sha256Hex(token))
		.first<TokenRow>();
	if (!row || Number(row.expires_at) < Date.now()) return null;
	return row;
}

/** RFC 7009: revoke an access or refresh token, scoped to the calling client. */
export async function revokeToken(db: D1Database, token: string, clientId: string): Promise<void> {
	if (!token || token.length > 256) return;
	await db
		.prepare('DELETE FROM oauth_tokens WHERE token_hash = ? AND client_id = ?')
		.bind(await sha256Hex(token), clientId)
		.run();
}
