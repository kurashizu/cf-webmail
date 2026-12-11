// Shared HTTP helpers for the OAuth + MCP endpoints: CORS, OAuth-style JSON
// errors, discovery metadata and redirect-URI validation.

import { ALL_SCOPES } from './store';

/** These endpoints are bearer/client-credential based, never cookie based,
 * so a wildcard CORS policy is safe and lets browser-based MCP clients
 * (e.g. the MCP Inspector) talk to them. */
export const CORS_HEADERS: Record<string, string> = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
	'access-control-allow-headers':
		'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
	'access-control-expose-headers': 'www-authenticate, mcp-session-id',
	'access-control-max-age': '86400'
};

export function corsPreflight(): Response {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function jsonResponse(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'content-type': 'application/json',
			'cache-control': 'no-store',
			pragma: 'no-cache',
			...CORS_HEADERS,
			...extra
		}
	});
}

export function oauthError(status: number, error: string, description?: string, extra: Record<string, string> = {}): Response {
	return jsonResponse(description ? { error, error_description: description } : { error }, status, extra);
}

export function mcpResourceUrl(origin: string): string {
	return `${origin}/mcp`;
}

export function protectedResourceMetadataUrl(origin: string): string {
	return `${origin}/.well-known/oauth-protected-resource/mcp`;
}

/** RFC 9728 protected-resource metadata for /mcp. */
export function protectedResourceMetadata(origin: string, appName: string) {
	return {
		resource: mcpResourceUrl(origin),
		authorization_servers: [origin],
		scopes_supported: ALL_SCOPES,
		bearer_methods_supported: ['header'],
		resource_name: appName
	};
}

/** RFC 8414 authorization-server metadata. */
export function authorizationServerMetadata(origin: string) {
	return {
		issuer: origin,
		authorization_endpoint: `${origin}/oauth/authorize`,
		token_endpoint: `${origin}/oauth/token`,
		registration_endpoint: `${origin}/oauth/register`,
		revocation_endpoint: `${origin}/oauth/revoke`,
		response_types_supported: ['code'],
		response_modes_supported: ['query'],
		grant_types_supported: ['authorization_code', 'refresh_token'],
		code_challenge_methods_supported: ['S256'],
		token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
		revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
		scopes_supported: ALL_SCOPES,
		authorization_response_iss_parameter_supported: true
	};
}

/**
 * Redirect URIs must be https, or http on a loopback host (native/CLI
 * clients), with no fragment. Custom schemes are refused.
 */
export function isAllowedRedirectUri(raw: string): boolean {
	if (typeof raw !== 'string' || raw.length > 2000) return false;
	let u: URL;
	try {
		u = new URL(raw);
	} catch {
		return false;
	}
	if (u.hash) return false;
	if (u.username || u.password) return false;
	if (u.protocol === 'https:') return true;
	if (u.protocol === 'http:') {
		return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
	}
	return false;
}

/**
 * Pull client credentials from either HTTP Basic (client_secret_basic) or
 * the form body (client_secret_post / public clients).
 */
export function readClientCredentials(
	request: Request,
	form: URLSearchParams
): { clientId: string; clientSecret: string | null } {
	const auth = request.headers.get('authorization') || '';
	if (auth.toLowerCase().startsWith('basic ')) {
		try {
			const decoded = atob(auth.slice(6).trim());
			const idx = decoded.indexOf(':');
			if (idx > 0) {
				return {
					clientId: decodeURIComponent(decoded.slice(0, idx)),
					clientSecret: decodeURIComponent(decoded.slice(idx + 1))
				};
			}
		} catch {
			// fall through to the form body
		}
	}
	return {
		clientId: form.get('client_id') || '',
		clientSecret: form.get('client_secret')
	};
}

/** Read an application/x-www-form-urlencoded body (or JSON, leniently). */
export async function readForm(request: Request): Promise<URLSearchParams> {
	const ct = (request.headers.get('content-type') || '').toLowerCase();
	if (ct.includes('application/json')) {
		const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
		const params = new URLSearchParams();
		for (const [k, v] of Object.entries(body || {})) {
			if (v != null) params.set(k, String(v));
		}
		return params;
	}
	const text = await request.text().catch(() => '');
	return new URLSearchParams(text);
}
