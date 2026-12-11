import type { RequestHandler } from './$types';
import { corsPreflight, jsonResponse, protectedResourceMetadata } from '$lib/server/oauth/http';

// RFC 9728 protected-resource metadata. Served at both
// /.well-known/oauth-protected-resource and …/oauth-protected-resource/mcp
// (the path-suffixed form MCP clients derive from the /mcp URL).
export const GET: RequestHandler = async ({ url, platform }) => {
	const appName = platform?.env?.APP_NAME || 'KRSZ Mail';
	return jsonResponse(protectedResourceMetadata(url.origin, appName), 200, {
		'cache-control': 'public, max-age=300'
	});
};

export const OPTIONS: RequestHandler = async () => corsPreflight();
