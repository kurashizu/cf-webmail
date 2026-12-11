// Validation for /oauth/authorize, shared by the consent page's load and
// its form action so the approve step re-checks everything it was shown.

import { getClient, normalizeScope, type OAuthClient } from './store';
import { mcpResourceUrl } from './http';

export interface AuthorizeRequest {
	client: OAuthClient;
	redirectUri: string;
	state: string | null;
	scope: string;
	codeChallenge: string;
	resource: string | null;
}

export type AuthorizeValidation =
	| { kind: 'ok'; request: AuthorizeRequest }
	/** Can't safely redirect (unknown client / redirect URI): show an error page. */
	| { kind: 'fatal'; message: string }
	/** Redirect URI is trusted: report the error back to the client. */
	| { kind: 'redirect'; location: string };

export function errorRedirect(
	redirectUri: string,
	issuer: string,
	error: string,
	state: string | null,
	description?: string
): string {
	const u = new URL(redirectUri);
	u.searchParams.set('error', error);
	if (description) u.searchParams.set('error_description', description);
	if (state) u.searchParams.set('state', state);
	u.searchParams.set('iss', issuer);
	return u.toString();
}

export async function validateAuthorizeRequest(db: D1Database, url: URL): Promise<AuthorizeValidation> {
	const p = url.searchParams;
	const clientId = p.get('client_id') || '';
	const client = clientId ? await getClient(db, clientId) : null;
	if (!client) return { kind: 'fatal', message: 'Unknown client_id. Re-add the connector so it can register again.' };

	let redirectUri = p.get('redirect_uri') || '';
	if (!redirectUri && client.redirect_uris.length === 1) redirectUri = client.redirect_uris[0];
	if (!redirectUri || !client.redirect_uris.includes(redirectUri)) {
		return { kind: 'fatal', message: 'redirect_uri is not registered for this client.' };
	}

	const state = p.get('state');
	const issuer = url.origin;
	const fail = (error: string, description: string) =>
		({ kind: 'redirect', location: errorRedirect(redirectUri, issuer, error, state, description) }) as const;

	if (p.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');

	const codeChallenge = p.get('code_challenge') || '';
	const method = p.get('code_challenge_method') || 'plain';
	if (!codeChallenge || method !== 'S256' || !/^[A-Za-z0-9\-_]{43}$/.test(codeChallenge)) {
		return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required.');
	}

	const resource = p.get('resource');
	if (resource && resource.replace(/\/$/, '') !== mcpResourceUrl(url.origin)) {
		return fail('invalid_target', 'Unknown resource.');
	}

	const scope = normalizeScope(p.get('scope'));
	if (!scope) return fail('invalid_scope', 'None of the requested scopes are supported.');

	return {
		kind: 'ok',
		request: {
			client,
			redirectUri,
			state,
			scope,
			codeChallenge,
			resource: resource ? mcpResourceUrl(url.origin) : null
		}
	};
}
