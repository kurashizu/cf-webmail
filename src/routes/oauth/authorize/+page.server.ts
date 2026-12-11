import type { Actions, PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { validateAuthorizeRequest, errorRedirect } from '$lib/server/oauth/authorize';
import { createAuthCode, markClientUsed } from '$lib/server/oauth/store';
import { auditAsync } from '$lib/server/audit/log';

// Consent screen for MCP / OAuth clients. Not in PUBLIC_PATHS, so
// hooks.server.ts sends signed-out visitors to /login?next=<this URL> and
// they land back here after signing in.

const NO_FRAMING = {
	'x-frame-options': 'DENY',
	'content-security-policy': "frame-ancestors 'none'",
	'cache-control': 'no-store'
};

export const load: PageServerLoad = async ({ url, locals, platform, setHeaders }) => {
	if (!locals.user) throw redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
	setHeaders(NO_FRAMING);

	const result = await validateAuthorizeRequest(platform!.env.DB, url);
	if (result.kind === 'fatal') throw error(400, result.message);
	if (result.kind === 'redirect') throw redirect(303, result.location);

	const { client, redirectUri, scope } = result.request;
	return {
		clientName: client.client_name,
		redirectHost: new URL(redirectUri).host,
		scopes: scope.split(' '),
		email: locals.user.email
	};
};

export const actions: Actions = {
	default: async ({ request, url, locals, platform }) => {
		if (!locals.user) throw redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
		const env = platform!.env;

		const result = await validateAuthorizeRequest(env.DB, url);
		if (result.kind === 'fatal') throw error(400, result.message);
		if (result.kind === 'redirect') throw redirect(303, result.location);
		const req = result.request;

		const form = await request.formData();
		if (form.get('decision') !== 'allow') {
			throw redirect(303, errorRedirect(req.redirectUri, url.origin, 'access_denied', req.state, 'The user denied access.'));
		}

		const code = await createAuthCode(env.DB, {
			client_id: req.client.client_id,
			account_id: locals.user.accountId,
			redirect_uri: req.redirectUri,
			code_challenge: req.codeChallenge,
			scope: req.scope,
			resource: req.resource
		});
		await markClientUsed(env.DB, req.client.client_id);

		auditAsync(platform!.context, env.DB, {
			accountId: locals.user.accountId,
			actorEmail: locals.user.email,
			event: 'oauth.grant',
			detail: {
				client_id: req.client.client_id,
				client_name: req.client.client_name,
				redirect_host: new URL(req.redirectUri).host,
				scope: req.scope
			}
		});

		const target = new URL(req.redirectUri);
		target.searchParams.set('code', code);
		if (req.state) target.searchParams.set('state', req.state);
		target.searchParams.set('iss', url.origin);
		throw redirect(303, target.toString());
	}
};
