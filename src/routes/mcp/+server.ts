import type { RequestHandler } from './$types';
import { verifyAccessToken } from '$lib/server/oauth/store';
import {
	CORS_HEADERS,
	corsPreflight,
	jsonResponse,
	mcpResourceUrl,
	protectedResourceMetadataUrl
} from '$lib/server/oauth/http';
import { handleRpc, rpcError, type McpContext } from '$lib/server/mcp/server';
import { findAccountById } from '$lib/server/db/queries';

// MCP endpoint (streamable HTTP transport, stateless). Clients POST
// JSON-RPC messages with an OAuth bearer token from /oauth/token and get
// plain JSON responses back; there is no server-initiated SSE stream, so
// GET answers 405 as the spec allows.

function unauthorized(origin: string, error?: string): Response {
	const params = [`resource_metadata="${protectedResourceMetadataUrl(origin)}"`];
	if (error) params.unshift(`error="${error}"`);
	return jsonResponse({ error: error || 'unauthorized' }, 401, {
		'www-authenticate': `Bearer ${params.join(', ')}`
	});
}

export const POST: RequestHandler = async ({ request, url, platform }) => {
	const env = platform?.env;
	if (!env?.DB) return jsonResponse(rpcError(null, -32603, 'Server not configured'), 503);

	const auth = request.headers.get('authorization') || '';
	const match = /^Bearer\s+(.+)$/i.exec(auth);
	if (!match) return unauthorized(url.origin);

	let token;
	try {
		token = await verifyAccessToken(env.DB, match[1].trim());
	} catch (err) {
		console.error('[mcp] token lookup failed', err);
		return jsonResponse(rpcError(null, -32603, 'Temporarily unavailable'), 503, { 'retry-after': '2' });
	}
	if (!token) return unauthorized(url.origin, 'invalid_token');
	if (token.resource && token.resource !== mcpResourceUrl(url.origin)) {
		return unauthorized(url.origin, 'invalid_token');
	}

	const account = (await findAccountById(env.DB, token.account_id)) as { email?: string } | null;
	if (!account) return unauthorized(url.origin, 'invalid_token');

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return jsonResponse(rpcError(null, -32700, 'Parse error'), 400);
	}

	const ctx: McpContext = {
		env,
		accountId: token.account_id,
		email: String(account.email || ''),
		scope: token.scope,
		appName: env.APP_NAME || 'KRSZ Mail'
	};

	if (Array.isArray(body)) {
		// JSON-RPC batch (allowed by the 2025-03-26 transport).
		if (body.length === 0) return jsonResponse(rpcError(null, -32600, 'Invalid Request'), 400);
		const results = (await Promise.all(body.map((m) => handleRpc(m, ctx)))).filter(Boolean);
		return results.length ? jsonResponse(results) : new Response(null, { status: 202, headers: CORS_HEADERS });
	}

	const result = await handleRpc(body, ctx);
	if (!result) return new Response(null, { status: 202, headers: CORS_HEADERS });
	return jsonResponse(result);
};

const notAllowed: RequestHandler = async () =>
	new Response(null, { status: 405, headers: { allow: 'POST, OPTIONS', ...CORS_HEADERS } });

export const GET = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS: RequestHandler = async () => corsPreflight();
