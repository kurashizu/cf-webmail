import type { RequestHandler } from './$types';
import { authenticateClient, getClient, revokeToken } from '$lib/server/oauth/store';
import { corsPreflight, oauthError, readClientCredentials, readForm, CORS_HEADERS } from '$lib/server/oauth/http';

// RFC 7009 token revocation. Always 200 for a known client, whether or not
// the token existed, so the endpoint can't be used to probe tokens.
export const POST: RequestHandler = async ({ request, platform }) => {
	const db = platform?.env?.DB;
	if (!db) return oauthError(503, 'temporarily_unavailable');

	const form = await readForm(request);
	const { clientId, clientSecret } = readClientCredentials(request, form);
	const client = clientId ? await getClient(db, clientId) : null;
	if (!client || !(await authenticateClient(client, clientSecret))) {
		return oauthError(401, 'invalid_client');
	}
	const token = form.get('token') || '';
	if (token) await revokeToken(db, token, client.client_id);
	return new Response(null, { status: 200, headers: { 'cache-control': 'no-store', ...CORS_HEADERS } });
};

export const OPTIONS: RequestHandler = async () => corsPreflight();
