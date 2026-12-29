import type { Handle } from '@sveltejs/kit';
import {
	verifySession,
	loadSession,
	needsTouch,
	touchSession,
	shouldRenew,
	signSession,
	setSessionCookie
} from '$lib/server/auth/session';
import { API_KEY_PREFIX, findApiKeyUser, scopeFor, touchApiKey } from '$lib/server/auth/api-keys';
import {
	DEFAULT_LOCALE,
	COOKIE_NAME,
	isLocale,
	negotiateLocale
} from '$lib/i18n/locale';

const PUBLIC_PATHS = [
	'/',
	'/login',
	'/register',
	'/terms',
	'/api/health',
	// MCP + OAuth endpoints authenticate with bearer tokens / client
	// credentials, never the session cookie. /oauth/authorize is NOT public:
	// it needs the signed-in user to approve the grant.
	'/mcp',
	'/.well-known',
	'/oauth/register',
	'/oauth/token',
	'/oauth/revoke'
];

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;

	// ── Locale detection ───────────────────────────────────────────────
	// Order: cookie > Accept-Language > default.
	const cookieLocale = event.cookies.get(COOKIE_NAME);
	const negotiated = negotiateLocale(event.request.headers.get('accept-language'));
	event.locals.locale =
		(cookieLocale && isLocale(cookieLocale) && cookieLocale) || negotiated || DEFAULT_LOCALE;

	const token = event.cookies.get('session');
	const env = event.platform?.env;

	// API keys: JSON endpoints only. A request that presents one is judged on the
	// key alone and never falls back to a cookie.
	const bearer = /^Bearer\s+(\S+)$/i.exec(event.request.headers.get('authorization') || '')?.[1];
	if (bearer?.startsWith(API_KEY_PREFIX) && event.url.pathname.startsWith('/api/')) {
		return handleApiKey(event, resolve, bearer);
	}

	if (token && env) {
		const authResult = await authenticate(event, env, token);
		if (authResult === 'unavailable') {
			// The session store couldn't be read. Don't treat that as "signed
			// out" — redirecting to /login here is what used to log people out
			// at random. Fail this one request and let the next one retry.
			return new Response('Service temporarily unavailable, please retry.', {
				status: 503,
				headers: { 'retry-after': '2', 'cache-control': 'no-store' }
			});
		}
	}

	const path = event.url.pathname;
	const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'));

	if (!event.locals.user && !isPublic) {
		return new Response(null, {
			status: 303,
			// Keep the query string so flows like /oauth/authorize?client_id=…
			// resume exactly where they were after signing in.
			headers: { location: `/login?next=${encodeURIComponent(path + event.url.search)}` }
		});
	}

	if (event.locals.user && (path === '/login' || path === '/register')) {
		return new Response(null, {
			status: 303,
			headers: { location: '/inbox' }
		});
	}

	// Replace the static <html lang="en"> with the resolved locale so screen
	// readers, browser translation features, and search engine hints pick up
	// the right language before any client JS runs.
	// A pinned theme is stamped here too, so there is no flash of the other one.
	const theme = event.cookies.get('krsz-theme');
	const themeColor = theme === 'light' ? '#eff5f1' : theme === 'dark' ? '#0f1512' : null;
	return resolve(event, {
		transformPageChunk: ({ html }) => {
			const themeAttr = themeColor ? ` data-theme="${theme}"` : '';
			html = html.replace('<html lang="en"', `<html lang="${event.locals.locale}"${themeAttr}`);
			// The landing page is dark only.
			const barColor = event.url.pathname === '/' ? '#0f1512' : themeColor;
			if (barColor) {
				html = html.replace(/(<meta name="theme-color" content=")#[0-9a-f]{6}/g, `$1${barColor}`);
			}
			return html;
		}
	});
};

type SessionEnv = NonNullable<App.Platform['env']>;

async function handleApiKey(
	event: Parameters<Handle>[0]['event'],
	resolve: Parameters<Handle>[0]['resolve'],
	key: string
): Promise<Response> {
	const fail = (status: number, message: string) =>
		new Response(JSON.stringify({ message }), {
			status,
			headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
		});
	const env = event.platform?.env;
	if (!env) return fail(503, 'Service temporarily unavailable');

	let user: Awaited<ReturnType<typeof findApiKeyUser>>;
	try {
		user = await findApiKeyUser(env.DB, env.SESSIONS, key);
	} catch (err) {
		console.error('[auth] API key lookup failed', err);
		return fail(503, 'Service temporarily unavailable');
	}
	if (!user) return fail(401, 'Invalid API key');

	const scope = scopeFor(event.request.method, event.route.id);
	if (!scope) return fail(403, 'This endpoint is not available to API keys');
	if (!user.scopes.includes(scope)) return fail(403, `This key lacks the ${scope} scope`);

	// Always the plain user role: a key can never act as an administrator.
	event.locals.user = { email: user.email, accountId: user.accountId, role: 'user', sid: `apikey:${user.keyId}` };
	if (user.stale) {
		const touch = touchApiKey(env.DB, user.keyId).catch((err) => console.warn('[auth] key lastUsed update failed', err));
		event.platform?.context?.waitUntil(touch);
	}
	return resolve(event);
}

/**
 * Resolve the session cookie into event.locals.user.
 *
 * Only a definitive answer signs the user out: a bad/expired JWT, or a
 * session row that was revoked or expired. A D1 error returns
 * 'unavailable' instead, and a failed lastSeen bump or KV read never
 * affects the request.
 */
async function authenticate(
	event: Parameters<Handle>[0]['event'],
	env: SessionEnv,
	token: string
): Promise<'ok' | 'signed-out' | 'unavailable'> {
	let payload: Awaited<ReturnType<typeof verifySession>>;
	try {
		payload = await verifySession(token, env.JWT_SECRET);
	} catch {
		return 'signed-out'; // bad signature or expired
	}
	if (!payload.sid) return 'signed-out';

	let session: Awaited<ReturnType<typeof loadSession>>;
	try {
		session = await loadSession(env.DB, payload.accountId, payload.sid, {
			kv: env.SESSIONS,
			token,
			userAgent: event.request.headers.get('user-agent')
		});
	} catch (err) {
		console.error('[auth] session lookup failed', err);
		return 'unavailable';
	}
	if (!session) return 'signed-out';

	let disabled: string | null = null;
	try {
		disabled = await env.SESSIONS.get(`disabled:${payload.accountId}`);
	} catch (err) {
		// Disabling an account also deletes its session rows, so the row
		// check above already covers it; a KV hiccup must not sign anyone out.
		console.warn('[auth] disabled-flag read failed', err);
	}
	if (disabled === '1') return 'signed-out';

	event.locals.user = {
		email: payload.email,
		accountId: payload.accountId,
		role: payload.role === 'admin' ? 'admin' : 'user',
		sid: payload.sid
	};

	if (needsTouch(session)) {
		const touch = touchSession(env.DB, payload.sid).catch((err) =>
			console.warn('[auth] lastSeen update failed', err)
		);
		if (event.platform?.context) event.platform.context.waitUntil(touch);
	}

	if (shouldRenew(payload.iat)) {
		try {
			const renewed = await signSession(
				{ accountId: payload.accountId, email: payload.email, role: payload.role, sid: payload.sid },
				env.JWT_SECRET
			);
			setSessionCookie(event.cookies, renewed.token, event.url);
		} catch (err) {
			console.warn('[auth] session renewal failed', err);
		}
	}
	return 'ok';
}
