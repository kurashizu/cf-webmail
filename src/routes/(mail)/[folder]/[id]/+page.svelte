<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { formatAddresses, formatDate, initials } from '$lib/format';
	import { toastStore } from '$lib/toast';
	import { t, type Locale } from '$lib/i18n';
	import { isDark } from '$lib/theme';
	import Icon from '$lib/components/Icon.svelte';

	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	const FOLDER_KEY: Record<string, string> = {
		INBOX: 'nav.inbox',
		Starred: 'nav.starred',
		Sent: 'nav.sent',
		Drafts: 'nav.drafts',
		Trash: 'nav.trash'
	};
	function folderLabel(name: string): string {
		const key = FOLDER_KEY[name];
		return key ? tt(key) : name;
	}

	let bodyHtml = $state('');
	let bodyText = $state('');
	let renderMode = $state<'html' | 'text'>('html');
	let bodyFrame = $state<HTMLIFrameElement | null>(null);
	let loading = $state(true);
	let actionBusy = $state(false);
	let error = $state<string | null>(null);
	let starred = $state(false);
	$effect(() => {
		starred = data.message.flags.includes('\\Flagged');
	});
	let frameHeight = $state(420);
	let readProgress = $state(0);

	const replySubject = $derived(
		/^re:/i.test(data.message.subject) ? data.message.subject : `${tt('message.subjectPrefix')} ${data.message.subject}`
	);
	const replyHref = $derived(
		`/compose?to=${encodeURIComponent(data.message.fromAddr || '')}&subject=${encodeURIComponent(replySubject)}`
	);

	async function loadBodies() {
		loading = true;
		error = null;
		try {
			await Promise.all([fetchBody('html'), fetchBody('text')]);
		} catch {
			error = tt('message.bodyError');
		} finally {
			loading = false;
		}
	}

	/** Parent CSS variables don't cascade into a srcdoc iframe, so the canvas
	 * uses literal colours. In dark mode, mail that sets its own colours is
	 * assumed to expect white paper (dark text on a dark canvas would vanish);
	 * unstyled mail follows the app theme. */
	const STYLES_OWN_COLORS = /bgcolor\s*=|<font[^>]*\scolor\s*=|(?:^|[;{"'\s])(?:background(?:-color)?|color)\s*:/i;

	function injectBaseStyles(html: string, dark: boolean): string {
		const darkCanvas = dark && !STYLES_OWN_COLORS.test(html);
		const [scheme, background, text, link] = darkCanvas
			? ['dark', '#171d1b', '#dee4e0', '#86d6be']
			: ['light', '#ffffff', '#171d1b', '#0f6b57'];
		const padding = dark && !darkCanvas ? '12px' : '0';
		return `<style>:root{color-scheme:${scheme}}html{background:${background}}body{margin:0;padding:${padding};color:${text};font-family:Roboto,system-ui,sans-serif;font-size:14px;line-height:1.5;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{color:${link}}</style>${html}`;
	}

	const emailSrcdoc = $derived(bodyHtml ? injectBaseStyles(bodyHtml, $isDark) : '');

	async function fetchBody(kind: 'html' | 'text') {
		const has = kind === 'html' ? data.message.hasHtml : data.message.hasText;
		const loaded = kind === 'html' ? bodyHtml : bodyText;
		if (!has || loaded !== '') return;
		try {
			const response = await fetch(`/api/messages/${data.message.id}/body?kind=${kind}`);
			if (response.ok) {
				const result = (await response.json()) as { body?: string };
				const body = result.body || '';
				if (kind === 'html') bodyHtml = body;
				else bodyText = body;
			}
		} catch {
			// Ignore — the sibling body (or the empty state) still renders.
		}
	}

	function setRenderMode(mode: 'html' | 'text') {
		if (mode === 'html' && !data.message.hasHtml) return;
		if (mode === 'text' && !data.message.hasText) return;
		renderMode = mode;
		if (mode === 'html' && bodyHtml === '' && data.message.hasHtml) void fetchBody('html');
		if (mode === 'text' && bodyText === '' && data.message.hasText) void fetchBody('text');
	}

	let currentId = '';
	$effect(() => {
		const id = data.message.id;
		if (id === currentId) return;
		currentId = id;
		renderMode = data.message.hasHtml ? 'html' : 'text';
		bodyHtml = '';
		bodyText = '';
		void loadBodies();
	});

	/** Let mail links open in a new tab instead of being swallowed by the sandbox. */
	function hijackFrameClicks(event: MouseEvent) {
		try {
			const target = event.target as Element | null;
			if (!target || typeof target.closest !== 'function') return;
			const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
			if (!anchor) return;
			const href = String(anchor.getAttribute('href') || '').trim();
			if (/^(https?:\/\/|mailto:)/i.test(href)) {
				event.preventDefault();
				event.stopPropagation();
				window.open(href, '_blank', 'noopener,noreferrer');
			}
		} catch {
			// Sandbox may refuse to expose the document — ignore.
		}
	}

	/** Height of the mail itself; scrollHeight would never drop below the frame's. */
	function contentHeight(doc: Document | null): number {
		if (!doc?.body) return 0;
		return Math.ceil(Math.max(doc.documentElement.getBoundingClientRect().height, doc.body.scrollHeight));
	}

	function resizeFrame(event: Event) {
		const frame = event.currentTarget as HTMLIFrameElement;
		try {
			const doc = frame.contentDocument;
			const height = contentHeight(doc) || 420;
			// No upper cap: the iframe grows to fit the full message body.
			frameHeight = Math.max(height + 24, 80);
			// Keep re-measuring as the content changes (e.g. images finishing loading).
			if (doc?.body) {
				const observer = new ResizeObserver(() => {
					try {
						const h = contentHeight(doc);
						if (h) frameHeight = Math.max(h + 24, 80);
					} catch {
						/* ignore */
					}
				});
				observer.observe(doc.body);
			}
			// Hook link handling once per document (every srcdoc load is a fresh one).
			doc?.addEventListener('click', hijackFrameClicks, true);
		} catch {
			frameHeight = 520;
		}
	}

	async function toggleStar() {
		if (actionBusy) return;
		actionBusy = true;
		error = null;
		try {
			const response = await fetch(`/api/messages/${data.message.id}/star`, { method: 'POST' });
			if (!response.ok) throw new Error();
			const result = (await response.json()) as { flags: string[] };
			starred = result.flags.includes('\\Flagged');
			await invalidateAll();
			toastStore.success(starred ? tt('toast.message.starred') : tt('toast.message.unstarred'));
		} catch {
			toastStore.error(tt('message.failed'));
		} finally {
			actionBusy = false;
		}
	}

	async function moveTo(folder: string) {
		if (actionBusy) return;
		actionBusy = true;
		error = null;
		try {
			const response = await fetch(`/api/messages/${data.message.id}/move`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ folder })
			});
			if (!response.ok) throw new Error();
			toastStore.info(folder === 'Trash' ? tt('message.movedToTrash') : tt('message.movedToFolder', { folder }));
			location.href = data.folderSlug === 'starred' ? '/starred' : '/inbox';
		} catch {
			toastStore.error(tt('message.failedMove'));
			actionBusy = false;
		}
	}

	async function markUnread() {
		if (actionBusy) return;
		actionBusy = true;
		error = null;
		try {
			const response = await fetch(`/api/messages/${data.message.id}/read`, { method: 'DELETE' });
			if (!response.ok) throw new Error();
			toastStore.info(tt('toast.message.markedUnread'));
			location.href = `/${data.folderSlug}`;
		} catch {
			toastStore.error(tt('message.failed'));
			actionBusy = false;
		}
	}

	onMount(async () => {
		const response = await fetch(`/api/messages/${data.message.id}/read`, { method: 'POST' });
		if (response.ok) await invalidateAll();
	});

	onMount(() => {
		// Reading progress — track how far through the article the user has scrolled.
		// Done off the .main element (which is the scroll container in the mail layout)
		// so the calculation stays accurate on long bodies inside the iframe-less view.
		const main = document.querySelector<HTMLElement>('.main');
		if (!main) return;
		let ticking = false;
		const update = () => {
			ticking = false;
			const max = main.scrollHeight - main.clientHeight;
			readProgress = max > 0 ? Math.min(1, Math.max(0, main.scrollTop / max)) : 0;
		};
		const onScroll = () => {
			if (ticking) return;
			ticking = true;
			requestAnimationFrame(update);
		};
		main.addEventListener('scroll', onScroll, { passive: true });
		update();
		return () => main.removeEventListener('scroll', onScroll);
	});
</script>

<svelte:head><title>{data.message.subject} · KRSZ Mail</title></svelte:head>

<article class="mail-page message-page">
	<div class="read-progress" aria-hidden="true" style:transform={`scaleX(${readProgress})`}></div>
	<nav class="list-toolbar" aria-label="Message actions">
		<a class="back icon-btn" href="/{data.folderSlug}" aria-label={folderLabel(data.folder)} title={folderLabel(data.folder)}>
			<Icon name="arrow_back" size={22} />
		</a>
		{#if data.folder !== 'Trash'}
			<button class="icon-btn" onclick={() => moveTo('Trash')} disabled={actionBusy} title={tt('inbox.moveToTrash')} aria-label={tt('common.delete')} data-action="trash">
				<Icon name="delete" size={22} />
			</button>
		{/if}
		<button class="icon-btn" onclick={markUnread} disabled={actionBusy} title={tt('message.markUnread')} aria-label={tt('message.markUnread')} data-action="mark-unread">
			<Icon name="mark_email_unread" size={22} />
		</button>
		<span class="spacer"></span>
		{#if data.message.hasHtml && data.message.hasText}
			<div class="view-toggle" role="group" aria-label={tt('message.viewModeAria')}>
				<button type="button" class:active={renderMode === 'html'} aria-pressed={renderMode === 'html'} onclick={() => setRenderMode('html')}>{tt('message.htmlView')}</button>
				<button type="button" class:active={renderMode === 'text'} aria-pressed={renderMode === 'text'} onclick={() => setRenderMode('text')}>{tt('message.textView')}</button>
			</div>
		{/if}
	</nav>

	<div class="page-body">
		{#if error}<div class="alert error" role="alert">{error}</div>{/if}

		<header class="message-head">
			<div class="subject-row">
				<h1>{data.message.subject}</h1>
				<button class="icon-btn" class:starred onclick={toggleStar} disabled={actionBusy} title={starred ? tt('message.starRemove') : tt('message.starAdd')} aria-label={starred ? tt('message.starRemove') : tt('message.starAdd')} data-action="star">
					<Icon name={starred ? 'star_fill' : 'star'} size={22} />
				</button>
			</div>
			<div class="sender-row">
				<div class="avatar" aria-hidden="true">{initials(data.message.fromName || data.message.fromAddr)}</div>
				<div class="sender">
					<div><strong>{data.message.fromName || data.message.fromAddr || tt('inbox.unknownSender')}</strong>{#if data.message.fromName}<span>&lt;{data.message.fromAddr}&gt;</span>{/if}</div>
					<p>{tt('compose.to')} {formatAddresses(data.message.to) || tt('inbox.unknownRecipient')}</p>
					{#if data.message.cc?.length}<p>{tt('compose.cc')}: {formatAddresses(data.message.cc)}</p>{/if}
				</div>
				<time datetime={new Date(data.message.receivedAt).toISOString()}>{formatDate(data.message.receivedAt)}</time>
			</div>
		</header>

		<section class="body">
			{#if loading}<div class="skeleton"><span></span><span></span><span></span><span></span></div>
			{:else if renderMode === 'html' && data.message.hasHtml && bodyHtml}<iframe bind:this={bodyFrame} srcdoc={emailSrcdoc} title="Message body" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" style:height={`${frameHeight}px`} onload={resizeFrame}></iframe>
			{:else if bodyText || data.message.hasText}<pre>{bodyText || ''}</pre>
			{:else}<p class="no-body">{tt('inbox.noPreview')}</p>{/if}
		</section>

		{#if data.attachments.length}
			<section class="attachments" aria-label={tt('message.attachmentsHeading')}>
				<h2><Icon name="attach_file" size={18} />{tt('message.attachmentsHeading')} ({data.attachments.length})</h2>
				<div class="attachment-grid">
					{#each data.attachments as attachment (attachment.id)}
						<a class="attachment-card" href="/api/messages/{data.message.id}/attachments/{attachment.id}">
							<Icon name="description" size={24} />
							<span><strong>{attachment.filename || tt('message.attachmentsHeading')}</strong><small>{Math.max(1, Math.ceil((attachment.size || 0) / 1024))} KB</small></span>
							<Icon name="download" />
						</a>
					{/each}
				</div>
			</section>
		{/if}

		<div class="reply-row">
			<a class="btn" href={replyHref}><Icon name="reply" />{tt('message.reply')}</a>
		</div>
	</div>
</article>

<style>
	.read-progress {
		position: absolute;
		top: 0;
		right: 0;
		left: 0;
		height: 4px;
		background: var(--md-primary);
		transform: scaleX(0);
		transform-origin: left center;
	}
	.spacer {
		flex: 1;
	}
	.view-toggle {
		display: inline-flex;
		overflow: hidden;
		border: 1px solid var(--md-outline);
		border-radius: var(--radius-full);
	}
	.view-toggle button {
		min-height: 32px;
		padding: 0 var(--space-4);
		font-size: 13px;
		font-weight: 500;
	}
	.view-toggle button + button {
		border-left: 1px solid var(--md-outline);
	}
	.view-toggle button.active {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.subject-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
	}
	h1 {
		flex: 1;
		min-width: 0;
		margin: var(--space-1) 0 var(--space-5);
		font-size: 22px;
		font-weight: 400;
		line-height: 28px;
		overflow-wrap: anywhere;
	}
	.starred {
		color: var(--color-star);
	}
	.sender-row {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
	}
	.sender {
		flex: 1;
		min-width: 0;
	}
	.sender > div {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: var(--space-2);
	}
	.sender strong {
		font-weight: 700;
	}
	.sender span,
	.sender p,
	time {
		color: var(--md-on-surface-variant);
		font-size: 12px;
		overflow-wrap: anywhere;
	}
	.sender p {
		margin: 2px 0 0;
	}
	time {
		flex: none;
	}
	.body {
		padding: var(--space-6) 0;
	}
	.body iframe {
		display: block;
		width: 100%;
		min-height: 80px;
		border: 0;
		border-radius: var(--radius-sm);
	}
	.body pre {
		margin: 0;
		color: var(--md-on-surface);
		font-family: inherit;
		font-size: 14px;
		line-height: 1.7;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.no-body {
		color: var(--md-on-surface-variant);
	}
	.skeleton {
		display: grid;
		gap: var(--space-3);
	}
	.skeleton span {
		height: 12px;
		border-radius: var(--radius-full);
		background: var(--md-surface-container-high);
		animation: pulse 1.4s ease-in-out infinite;
	}
	.skeleton span:nth-child(1) { width: 85%; }
	.skeleton span:nth-child(2) { width: 72%; }
	.skeleton span:nth-child(3) { width: 92%; }
	.skeleton span:nth-child(4) { width: 54%; }
	@keyframes pulse {
		50% {
			opacity: 0.5;
		}
	}
	.attachments {
		padding: var(--space-4) 0;
		border-top: 1px solid var(--md-outline-variant);
	}
	.attachments h2 {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0 0 var(--space-3);
		font-size: 14px;
		font-weight: 500;
	}
	.attachment-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: var(--space-2);
	}
	.attachment-card {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3);
		border: 1px solid var(--md-outline-variant);
		border-radius: var(--radius-md);
	}
	.attachment-card:hover {
		background: var(--md-hover);
	}
	.attachment-card span {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.attachment-card strong {
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.attachment-card small {
		color: var(--md-on-surface-variant);
	}
	.reply-row {
		display: flex;
		gap: var(--space-2);
		padding-top: var(--space-4);
	}
	@media (max-width: 760px) {
		.view-toggle button {
			padding: 0 var(--space-3);
		}
	}

	.message-page {
		position: relative;
	}
</style>
