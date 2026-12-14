// KRSZ Mail service worker.
//
// Strategy:
//   - Cache the app shell (HTML routes) network-first, fall back to a cached
//     copy when offline so the UI still loads when the network drops.
//   - Pass API requests straight through to the network — mail data has to
//     be live.
//   - Pre-cache the manifest, brand-mark, and icon assets on install so the
//     PWA install flow works offline too.

const VERSION = 'v4';
const STATIC_CACHE = `krsz-static-${VERSION}`;
const SHELL_CACHE = `krsz-shell-${VERSION}`;

const PRECACHE_URLS = [
	'/manifest.webmanifest',
	'/favicon.ico',
	'/favicon.svg',
	'/icon.png',
	'/icon-192.png',
	'/icon-512.png',
	'/icon-maskable-512.png',
	'/apple-touch-icon.png',
	'/brand-mark.svg'
];

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>KRSZ Mail · Offline</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<meta name="theme-color" content="#0f1512" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#eff5f1" media="(prefers-color-scheme: light)">
<style>
	:root { color-scheme: light dark; }
	body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 24px;
		box-sizing: border-box; background: light-dark(#eff5f1, #0f1512); color: light-dark(#171d1b, #dee4e0);
		font-family: Roboto, system-ui, sans-serif; font-size: 14px; line-height: 1.45; }
	.card { max-width: 420px; text-align: center; padding: 40px 32px 32px; border-radius: 28px;
		background: light-dark(#ffffff, #171d1b); }
	.brand { display: inline-flex; align-items: center; gap: 12px; margin-bottom: 24px; font-size: 20px; }
	.brand img { width: 32px; height: 32px; border-radius: 8px; }
	h1 { margin: 0 0 8px; font-size: 24px; font-weight: 400; }
	p { margin: 0 0 24px; color: light-dark(#3f4945, #bfc9c4); }
	button { height: 40px; padding: 0 24px; border: 0; border-radius: 20px; font: inherit; font-weight: 500;
		cursor: pointer; background: light-dark(#0f6b57, #86d6be); color: light-dark(#ffffff, #00382c); }
</style>
</head>
<body>
<div class="card">
	<div class="brand"><img src="/brand-mark.svg" alt="" width="28" height="28">KRSZ Mail</div>
	<h1>You&rsquo;re offline</h1>
	<p>KRSZ Mail needs a connection to load your mailbox. We&rsquo;ll retry as soon as you&rsquo;re back online.</p>
	<button onclick="location.reload()">Try again</button>
</div>
</body>
</html>`;

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(STATIC_CACHE)
			.then((cache) => cache.addAll(PRECACHE_URLS))
			.catch(() => undefined)
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(
					keys
						.filter((key) => key !== STATIC_CACHE && key !== SHELL_CACHE)
						.map((key) => caches.delete(key))
				)
			)
			.then(() => self.clients.claim())
	);
});

function isHtmlRequest(request) {
	const accept = request.headers.get('accept') || '';
	return request.mode === 'navigate' || (request.method === 'GET' && accept.includes('text/html'));
}

function isAssetRequest(url) {
	return (
		url.pathname.startsWith('/_app/') ||
		url.pathname.startsWith('/icons/') ||
		url.pathname === '/favicon.ico' ||
		url.pathname === '/favicon.svg' ||
		url.pathname === '/icon.png' ||
		url.pathname === '/icon-192.png' ||
		url.pathname === '/icon-512.png' ||
		url.pathname === '/apple-touch-icon.png' ||
		url.pathname === '/brand-mark.svg' ||
		url.pathname === '/manifest.webmanifest'
	);
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;

	const url = new URL(request.url);
	if (url.origin !== self.location.origin) return;

	// API and live data: always hit the network.
	if (url.pathname.startsWith('/api/')) return;

	// Hashed SvelteKit assets: cache-first because they're content-addressed.
	if (isAssetRequest(url)) {
		event.respondWith(
			caches.match(request).then((cached) => {
				if (cached) return cached;
				return fetch(request)
					.then((response) => {
						if (response && response.status === 200) {
							const copy = response.clone();
							caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
						}
						return response;
					})
					.catch(() => caches.match('/brand-mark.svg'));
			})
		);
		return;
	}

	// HTML navigation: network-first, fall back to shell cache, then offline page.
	if (isHtmlRequest(request)) {
		event.respondWith(
			fetch(request)
				.then((response) => {
					if (response && response.status === 200) {
						const copy = response.clone();
						caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
					}
					return response;
				})
				.catch(
					() =>
						caches
							.match(request)
							.then(
								(cached) =>
									cached ||
									new Response(OFFLINE_HTML, {
										status: 503,
										headers: { 'content-type': 'text/html; charset=utf-8' }
									})
							)
				)
		);
		return;
	}
});
