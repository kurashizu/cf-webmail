import type { RequestHandler } from './$types';
import { authorizationServerMetadata, corsPreflight, jsonResponse } from '$lib/server/oauth/http';

// RFC 8414 authorization-server metadata. The issuer is the site origin, so
// the suffixed form (/.well-known/oauth-authorization-server/…) returns the
// same document for clients that try it.
export const GET: RequestHandler = async ({ url }) =>
	jsonResponse(authorizationServerMetadata(url.origin), 200, {
		'cache-control': 'public, max-age=300'
	});

export const OPTIONS: RequestHandler = async () => corsPreflight();
