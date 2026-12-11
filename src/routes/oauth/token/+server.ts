import type { RequestHandler } from './$types';
import {
	authenticateClient,
	consumeAuthCode,
	consumeRefreshToken,
	getClient,
	issueTokens,
	markClientUsed,
	normalizeScope,
	pkceChallenge,
	timingSafeEqualStr
} from '$lib/server/oauth/store';
import { corsPreflight, jsonResponse, oauthError, readClientCredentials, readForm } from '$lib/server/oauth/http';
import { findAccountById } from '$lib/server/db/queries';

// OAuth 2.1 token endpoint: authorization_code (PKCE S256 required) and
// refresh_token (rotated on every use).
//
// Note: clients POST here as application/x-www-form-urlencoded with no
// Origin header, which SvelteKit's CSRF guard would refuse. The Worker
// wrapper in vite.config.ts stamps a same-origin Origin header on POSTs to
// this path (and /oauth/revoke) only — safe because neither endpoint uses
// the session cookie.
export const POST: RequestHandler = async ({ request, platform }) => {
	const env = platform?.env;
	if (!env?.DB) return oauthError(503, 'temporarily_unavailable');
	const db = env.DB;

	const form = await readForm(request);
	const { clientId, clientSecret } = readClientCredentials(request, form);
	const client = clientId ? await getClient(db, clientId) : null;
	if (!client || !(await authenticateClient(client, clientSecret))) {
		return oauthError(401, 'invalid_client', 'Unknown client or bad client credentials.');
	}

	const grantType = form.get('grant_type');

	if (grantType === 'authorization_code') {
		const code = form.get('code') || '';
		const verifier = form.get('code_verifier') || '';
		const redirectUri = form.get('redirect_uri') || '';
		if (!code || !verifier) return oauthError(400, 'invalid_request', 'code and code_verifier are required.');
		if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) {
			return oauthError(400, 'invalid_grant', 'Malformed code_verifier.');
		}

		const row = await consumeAuthCode(db, code);
		if (!row || row.client_id !== client.client_id) {
			return oauthError(400, 'invalid_grant', 'Authorization code is invalid, expired or already used.');
		}
		if (redirectUri && redirectUri !== row.redirect_uri) {
			return oauthError(400, 'invalid_grant', 'redirect_uri does not match the authorization request.');
		}
		if (!timingSafeEqualStr(await pkceChallenge(verifier), row.code_challenge)) {
			return oauthError(400, 'invalid_grant', 'PKCE verification failed.');
		}
		const resource = form.get('resource');
		if (resource && row.resource && resource !== row.resource) {
			return oauthError(400, 'invalid_target', 'resource does not match the authorization request.');
		}
		if (!(await findAccountById(db, row.account_id))) {
			return oauthError(400, 'invalid_grant', 'Account no longer exists.');
		}

		const tokens = await issueTokens(db, {
			clientId: client.client_id,
			accountId: row.account_id,
			scope: row.scope,
			resource: row.resource
		});
		await markClientUsed(db, client.client_id);
		return jsonResponse(tokens);
	}

	if (grantType === 'refresh_token') {
		const refresh = form.get('refresh_token') || '';
		if (!refresh) return oauthError(400, 'invalid_request', 'refresh_token is required.');
		const row = await consumeRefreshToken(db, refresh);
		if (!row || row.client_id !== client.client_id) {
			return oauthError(400, 'invalid_grant', 'Refresh token is invalid or expired.');
		}

		// A refresh may narrow the scope, never widen it.
		let scope = row.scope;
		const requested = form.get('scope');
		if (requested) {
			const narrowed = normalizeScope(requested)
				.split(' ')
				.filter((s) => s && row.scope.split(' ').includes(s));
			if (!narrowed.length) return oauthError(400, 'invalid_scope');
			scope = narrowed.join(' ');
		}

		if (!(await findAccountById(db, row.account_id))) {
			return oauthError(400, 'invalid_grant', 'Account no longer exists.');
		}
		const tokens = await issueTokens(db, {
			clientId: client.client_id,
			accountId: row.account_id,
			scope,
			resource: row.resource
		});
		return jsonResponse(tokens);
	}

	return oauthError(400, 'unsupported_grant_type');
};

export const OPTIONS: RequestHandler = async () => corsPreflight();
