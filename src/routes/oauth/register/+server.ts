import type { RequestHandler } from './$types';
import { registerClient, type OAuthClient } from '$lib/server/oauth/store';
import { corsPreflight, isAllowedRedirectUri, jsonResponse, oauthError } from '$lib/server/oauth/http';

const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const;

// RFC 7591 Dynamic Client Registration — how MCP clients (Claude's custom
// connectors, MCP Inspector, …) get a client_id. Registering grants nothing
// by itself: every grant still needs a signed-in user to approve it on
// /oauth/authorize, and clients nobody approves are pruned by the nightly cron.
export const POST: RequestHandler = async ({ request, platform }) => {
	const db = platform?.env?.DB;
	if (!db) return oauthError(503, 'temporarily_unavailable');

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || typeof body !== 'object') {
		return oauthError(400, 'invalid_client_metadata', 'Body must be a JSON object.');
	}

	const redirectUris = body.redirect_uris;
	if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
		return oauthError(400, 'invalid_redirect_uri', 'redirect_uris must list 1–10 URIs.');
	}
	for (const uri of redirectUris) {
		if (typeof uri !== 'string' || !isAllowedRedirectUri(uri)) {
			return oauthError(400, 'invalid_redirect_uri', 'Redirect URIs must be https (or http on localhost) with no fragment.');
		}
	}

	const requestedMethod = String(body.token_endpoint_auth_method || 'none');
	if (!(AUTH_METHODS as readonly string[]).includes(requestedMethod)) {
		return oauthError(400, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method.');
	}
	const authMethod = requestedMethod as OAuthClient['token_endpoint_auth_method'];

	const grantTypes = Array.isArray(body.grant_types) ? body.grant_types.map(String) : ['authorization_code', 'refresh_token'];
	if (grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
		return oauthError(400, 'invalid_client_metadata', 'Only authorization_code and refresh_token grants are supported.');
	}
	const responseTypes = Array.isArray(body.response_types) ? body.response_types.map(String) : ['code'];
	if (responseTypes.some((r) => r !== 'code')) {
		return oauthError(400, 'invalid_client_metadata', 'Only the code response type is supported.');
	}

	const rawName = typeof body.client_name === 'string' ? body.client_name.trim() : '';
	const clientName = rawName ? rawName.slice(0, 100) : null;

	const { client, clientSecret } = await registerClient(db, {
		clientName,
		redirectUris: redirectUris as string[],
		authMethod
	});

	return jsonResponse(
		{
			client_id: client.client_id,
			...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
			client_id_issued_at: Math.floor(client.created_at / 1000),
			client_name: client.client_name ?? undefined,
			redirect_uris: client.redirect_uris,
			token_endpoint_auth_method: client.token_endpoint_auth_method,
			grant_types: grantTypes,
			response_types: ['code']
		},
		201
	);
};

export const OPTIONS: RequestHandler = async () => corsPreflight();
