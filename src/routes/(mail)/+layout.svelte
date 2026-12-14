

<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import Toast from '$lib/components/Toast.svelte';
	import LanguagePicker from '$lib/components/LanguagePicker.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import type { IconName } from '$lib/components/icons';
	import BuildInfo from '$lib/components/BuildInfo.svelte';
	import { registerMailShortcuts } from '$lib/shortcuts';
	import { t, type Locale } from '$lib/i18n';

	let { data, children } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	/** Map an IMAP folder name (stored in D1) to a localized display label. */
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

	let searchQuery = $derived(page.url.pathname === '/search' ? page.url.searchParams.get('q') || '' : '');
	let mobileMenuOpen = $state(false);

	const PRIMARY_FOLDERS = new Set(['INBOX', 'Starred', 'Sent']);
	const FOLDER_ICONS = {
		INBOX: 'inbox',
		Starred: 'star',
		Sent: 'send',
		Drafts: 'draft',
		Trash: 'delete'
	} as const;

	function folderHref(name: string) {
		const slug = name.toLowerCase();
		return slug === 'inbox' ? '/inbox' : `/${slug}`;
	}

	function folderIcon(name: string, active: boolean): IconName {
		const base = FOLDER_ICONS[name as keyof typeof FOLDER_ICONS] ?? 'folder';
		return active ? (`${base}_fill` as IconName) : base;
	}

	const path = $derived(page.url.pathname);
	// Compose is offered wherever you browse mail, not while reading or writing.
	const showFab = $derived(['/inbox', '/starred', '/sent', '/drafts', '/trash', '/search'].includes(path));
	const overflowActive = $derived(
		['/drafts', '/trash', '/settings', '/api-docs', '/admin'].some((p) => path === p || path.startsWith(p + '/'))
	);

	function isActive(name: string) {
		const slug = name.toLowerCase();
		const target = slug === 'inbox' ? '/inbox' : `/${slug}`;
		if (data.currentPath === target) return true;
		if (data.currentPath.startsWith(target + '/')) return true;
		return false;
	}

	const primaryFolders = $derived(data.folders.filter((f: { name: string }) => PRIMARY_FOLDERS.has(f.name)));

	const overflowFolders = $derived(data.folders.filter((f: { name: string }) => !PRIMARY_FOLDERS.has(f.name)));

	function closeMobileMenu() {
		mobileMenuOpen = false;
	}

	$effect(() => {
		// Close the more sheet on navigation
		void data.currentPath;
		mobileMenuOpen = false;
	});

	// Android's back button / gesture closes the sheet instead of leaving the page.
	$effect(() => {
		if (!mobileMenuOpen || !('CloseWatcher' in window)) return;
		const watcher = new (window as any).CloseWatcher();
		watcher.onclose = closeMobileMenu;
		return () => watcher.destroy();
	});

	let searchInputEl: HTMLInputElement | undefined = $state();
	let scrolled = $state(false);

	// Inbox-level scroll position preservation: stash when leaving a list
	function preserveScroll() {
		const main = document.querySelector('.main');
		if (main) {
			sessionStorage.setItem('mail-scroll-pos', String(main.scrollTop));
		}
	}

	function restoreScroll() {
		const saved = sessionStorage.getItem('mail-scroll-pos');
		if (saved) {
			const main = document.querySelector('.main');
			if (main) {
				requestAnimationFrame(() => { main.scrollTop = parseInt(saved, 10); });
			}
			sessionStorage.removeItem('mail-scroll-pos');
		}
	}

	onMount(() => {
		// Restore scroll on back-navigation
		navigation.addEventListener('navigate', (e: Event) => {
			const navEvent = e as NavigateEvent;
			if (navEvent.navigationType === 'traverse') {
				setTimeout(restoreScroll, 50);
			}
		});
	});

	onMount(() => {
		// Toggle the scrolled state on the topbar so it can deepen its shadow
		// once the user has moved past the first viewport row. Cheap rAF-throttle
		// keeps it smooth on touchpads without re-querying the DOM each scroll.
		const main = document.querySelector<HTMLElement>('.main');
		if (!main) return;
		let ticking = false;
		const update = () => {
			ticking = false;
			scrolled = main.scrollTop > 6;
		};
		const onScroll = () => {
			if (ticking) return;
			ticking = true;
			requestAnimationFrame(update);
		};
		const onWindowScroll = () => (scrolled = window.scrollY > 6 || main.scrollTop > 6);
		main.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('scroll', onWindowScroll, { passive: true });
		update();
		return () => {
			main.removeEventListener('scroll', onScroll);
			window.removeEventListener('scroll', onWindowScroll);
		};
	});

	onMount(() => {
		const cleanup = registerMailShortcuts({
			search: () => {
				const path = page.url.pathname;
				if (path.startsWith('/search')) {
					// Focus the search field
					document.querySelector<HTMLInputElement>('.page-search input')?.focus();
				}
				goto('/search');
			},
			compose: () => { goto('/compose'); },
			reply: () => {
				const replyLink = document.querySelector<HTMLAnchorElement>('a[href^="/compose?to="]');
				if (replyLink) replyLink.click();
			},
			// Selectors use stable data-action attributes so keyboard shortcuts keep
			// working when button titles are localised.
			markUnread: () => {
				document.querySelector<HTMLButtonElement>('button[data-action="mark-unread"]')?.click();
			},
			star: () => {
				document.querySelector<HTMLButtonElement>('button[data-action="star"]')?.click();
			},
			trash: () => {
				document.querySelector<HTMLButtonElement>('button[data-action="trash"]')?.click();
			},
			archive: () => {
				document.querySelector<HTMLButtonElement>('button[data-action="archive"]')?.click();
			},
			inbox: () => { goto('/inbox'); },
			close: () => {
				const backLink = document.querySelector<HTMLAnchorElement>('a.back[href]');
				if (backLink) backLink.click();
			}
		});
		return cleanup;
	});
</script>

{#snippet folderLink(f: { name: string; unread_count: number })}
	{@const active = isActive(f.name)}
	<a class="nav-item" class:active href={folderHref(f.name)} aria-current={active ? 'page' : undefined} title={folderLabel(f.name)} onclick={closeMobileMenu}>
		<span class="indicator">
			<Icon name={folderIcon(f.name, active)} size={22} />
			{#if f.unread_count > 0}<span class="dot-badge">{f.unread_count > 99 ? '99+' : f.unread_count}</span>{/if}
		</span>
		<span class="label">{folderLabel(f.name)}</span>
		{#if f.unread_count > 0}<span class="count">{f.unread_count}</span>{/if}
	</a>
{/snippet}

{#snippet utilityLinks()}
	<a class="nav-item" class:active={path === '/settings'} href="/settings" title={tt('nav.settings')} onclick={closeMobileMenu}>
		<span class="indicator"><Icon name="settings" size={22} /></span>
		<span class="label">{tt('nav.settings')}</span>
	</a>
	<a class="nav-item" class:active={path === '/api-docs'} href="/api-docs" title={tt('nav.apiReference')} onclick={closeMobileMenu}>
		<span class="indicator"><Icon name="api" size={22} /></span>
		<span class="label">{tt('nav.apiReference')}</span>
	</a>
	<form method="POST" action="/logout">
		<button type="submit" class="nav-item" title={tt('common.signOut')}>
			<span class="indicator"><Icon name="logout" size={22} /></span>
			<span class="label">{tt('common.signOut')}</span>
		</button>
	</form>
{/snippet}

<div class="app" class:composing={path === '/compose'}>
	<Toast />
	<ConfirmDialog />
	<header class="topbar" class:scrolled>
		<a href="/inbox" class="brand" aria-label={tt('landing.signInAria', { brand: tt('common.brandName') })}>
			<img class="logo-mark" src="/brand-mark.svg" alt="" width="36" height="36" />
			<span class="brand-name">{tt('common.brandName')}</span>
		</a>
		<form class="top-search" action="/search" method="GET" role="search">
			<Icon name="search" size={22} />
			<input bind:this={searchInputEl} name="q" value={searchQuery} maxlength="100" placeholder={tt('mail.searchPlaceholder')} aria-label={tt('mail.searchPlaceholder')} />
			{#if searchQuery}<a class="icon-btn" href="/search" aria-label={tt('mail.searchClear')} title={tt('mail.searchClear')}><Icon name="close" /></a>{/if}
		</form>
		<div class="actions">
			<a class="icon-btn mobile-search" href="/search" aria-label={tt('mail.searchPlaceholderShort')} title={tt('mail.searchPlaceholderShort')}>
				<Icon name="search" size={24} />
			</a>
			<LanguagePicker locale={data.locale as Locale} variant="compact" />
			<ThemeToggle locale={data.locale as Locale} />
			<a class="avatar account" href="/settings" title={data.user.email} aria-label={`${tt('nav.settings')} · ${data.user.email}`}>
				{(data.user.email[0] || '?').toUpperCase()}
			</a>
		</div>
	</header>

	<div class="layout">
		<aside class="sidebar">
			<a href="/compose" class="compose" title={tt('nav.compose')}>
				<Icon name="edit" size={22} />
				<span class="label">{tt('nav.compose')}</span>
			</a>
			<nav>
				{#each data.folders as f (f.name)}{@render folderLink(f)}{/each}
			</nav>
			<div class="sidebar-footer">
				<nav>{@render utilityLinks()}</nav>
				<div class="account-line">
					<span>{data.user.email}</span>
					<BuildInfo />
				</div>
			</div>
		</aside>

		<main class="main">
			{@render children?.()}
		</main>
	</div>

	{#if showFab}
		<a class="fab" href="/compose" aria-label={tt('nav.compose')}><Icon name="edit" size={24} /></a>
	{/if}

	<nav class="bottom-nav" aria-label={tt('nav.quickNav')}>
		{#each primaryFolders as f (f.name)}{@render folderLink(f)}{/each}
		<button
			type="button"
			class="nav-item"
			class:active={mobileMenuOpen || overflowActive}
			aria-expanded={mobileMenuOpen}
			aria-controls="mobile-sheet"
			aria-label={mobileMenuOpen ? tt('nav.closeMenu') : tt('nav.openMenu')}
			onclick={() => (mobileMenuOpen = !mobileMenuOpen)}
		>
			<span class="indicator"><Icon name="menu" size={22} /></span>
			<span class="label">{tt('nav.folders')}</span>
		</button>
	</nav>

	{#if mobileMenuOpen}
		<button type="button" class="sheet-scrim" aria-label={tt('nav.closeMenu')} onclick={closeMobileMenu}></button>
		<div id="mobile-sheet" class="sheet" role="dialog" aria-modal="true" aria-label={tt('nav.foldersMenu')}>
			<div class="sheet-grip" aria-hidden="true"></div>
			<div class="sheet-account">
				<span class="avatar" aria-hidden="true">{(data.user.email[0] || '?').toUpperCase()}</span>
				<div>
					<strong>{data.user.email.split('@')[0]}</strong>
					<span>{data.user.email}</span>
				</div>
			</div>
			<nav>
				{#each overflowFolders as f (f.name)}{@render folderLink(f)}{/each}
			</nav>
			<nav>{@render utilityLinks()}</nav>
		</div>
	{/if}
</div>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') closeMobileMenu(); }} />

<style>
	.app {
		display: flex;
		flex-direction: column;
		height: 100vh;
		height: 100dvh;
		overflow: hidden;
		background: var(--md-background);
		/* Landscape notches in the installed app. */
		padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
	}

	.topbar {
		position: sticky;
		top: 0;
		z-index: 50;
		display: grid;
		grid-template-columns: var(--sidebar-width) minmax(0, 720px) 1fr;
		align-items: center;
		flex: none;
		height: calc(var(--header-height) + env(safe-area-inset-top, 0px));
		padding: env(safe-area-inset-top, 0px) var(--space-4) 0 0;
		background: var(--md-background);
	}

	.brand {
		display: inline-flex;
		align-items: center;
		justify-self: start;
		gap: var(--space-3);
		min-width: 0;
		padding-left: var(--space-5);
	}
	.logo-mark {
		width: 36px;
		height: 36px;
		border-radius: var(--radius-sm);
	}
	.brand-name {
		overflow: hidden;
		font-size: 20px;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.top-search {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		height: 48px;
		padding: 0 var(--space-2) 0 var(--space-4);
		border-radius: var(--radius-full);
		background: var(--md-surface-container-high);
		color: var(--md-on-surface-variant);
	}
	.top-search:focus-within {
		background: var(--md-panel);
		box-shadow: var(--md-elevation-1);
	}
	.top-search input:not([type='checkbox']):not([type='radio']) {
		flex: 1;
		min-width: 0;
		height: 100%;
		padding: 0;
		border: 0;
		box-shadow: none;
		font-size: 16px;
	}

	.actions {
		display: flex;
		align-items: center;
		justify-self: end;
		gap: var(--space-1);
	}
	.mobile-search {
		display: none;
	}
	.account {
		width: 32px;
		height: 32px;
		margin-left: var(--space-2);
	}

	.layout {
		display: grid;
		flex: 1;
		grid-template-columns: var(--sidebar-width) minmax(0, 1fr);
		min-height: 0;
	}

	.sidebar {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		min-height: 0;
		padding: var(--space-2) var(--space-3) var(--space-3);
		overflow-y: auto;
		overscroll-behavior: contain;
	}

	.compose {
		display: inline-flex;
		align-items: center;
		align-self: flex-start;
		gap: var(--space-3);
		min-height: 56px;
		padding: 0 var(--space-6) 0 var(--space-4);
		border-radius: var(--radius-lg);
		background: var(--md-primary-container);
		color: var(--md-on-primary-container);
		font-weight: 500;
		box-shadow: var(--md-elevation-1);
		transition: box-shadow var(--transition-base);
	}
	.compose:hover {
		box-shadow: var(--md-elevation-2);
	}

	nav {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	form {
		margin: 0;
	}

	.nav-item {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		width: 100%;
		min-height: 44px;
		padding: 0 var(--space-4);
		border-radius: var(--radius-full);
		color: var(--md-on-surface-variant);
		font-size: 14px;
		font-weight: 500;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--transition-base);
	}
	.nav-item:hover {
		background: var(--md-hover);
	}
	.nav-item.active {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
		font-weight: 700;
	}
	.indicator {
		position: relative;
		display: grid;
		place-items: center;
	}
	.label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.count {
		font-size: 12px;
	}
	.dot-badge {
		display: none;
		position: absolute;
		top: -6px;
		left: 14px;
		min-width: 16px;
		height: 16px;
		padding: 0 4px;
		border-radius: var(--radius-full);
		background: var(--md-error);
		color: var(--md-on-error);
		font-size: 11px;
		font-weight: 500;
		line-height: 16px;
		text-align: center;
	}

	.sidebar-footer {
		margin-top: auto;
		padding-top: var(--space-3);
		border-top: 1px solid var(--md-outline-variant);
	}
	.account-line {
		display: grid;
		gap: 2px;
		padding: var(--space-3) var(--space-4) 0;
		color: var(--md-outline);
		font-size: 12px;
	}
	.account-line span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.main {
		min-width: 0;
		min-height: 0;
		margin: 0 var(--space-4) var(--space-4) 0;
		overflow: auto;
		border-radius: var(--radius-lg);
		background: var(--md-panel);
	}

	.fab,
	.bottom-nav,
	.sheet,
	.sheet-scrim {
		display: none;
	}

	/* Medium widths (tablets, narrow desktop windows): navigation rail. */
	@media (max-width: 1099px) {
		.topbar {
			grid-template-columns: auto minmax(0, 1fr) auto;
			gap: var(--space-4);
		}
		.brand {
			padding-left: var(--space-5);
		}
		.brand-name {
			display: none;
		}
		.layout {
			grid-template-columns: var(--rail-width) minmax(0, 1fr);
		}
		.sidebar {
			align-items: center;
			padding-inline: var(--space-1);
		}
		.compose {
			justify-content: center;
			align-self: center;
			width: 56px;
			padding: 0;
		}
		.compose .label,
		.count,
		.account-line {
			display: none;
		}
		.sidebar nav,
		.sidebar-footer {
			width: 100%;
		}
		.sidebar .nav-item {
			flex-direction: column;
			justify-content: center;
			gap: 4px;
			min-height: 56px;
			padding: 4px 0;
			border-radius: var(--radius-lg);
			font-size: 12px;
			text-align: center;
		}
		.sidebar .nav-item:hover,
		.sidebar .nav-item.active {
			background: transparent;
		}
		.sidebar .indicator {
			width: 56px;
			height: 32px;
			border-radius: var(--radius-full);
		}
		.sidebar .nav-item:hover .indicator {
			background: var(--md-hover);
		}
		.sidebar .nav-item.active .indicator {
			background: var(--md-secondary-container);
		}
		.sidebar .label {
			flex: none;
			max-width: 100%;
		}
		.sidebar .dot-badge {
			display: block;
			left: 30px;
			top: 0;
		}
	}

	/* Short rail windows: utility links drop to icons so Sign out stays in view. */
	@media (min-width: 761px) and (max-width: 1099px) and (max-height: 820px) {
		.sidebar {
			gap: var(--space-2);
		}
		.sidebar .nav-item {
			min-height: 48px;
		}
		.sidebar-footer .nav-item {
			min-height: 36px;
		}
		.sidebar-footer .label {
			display: none;
		}
	}

	/* Compact: the document scrolls, navigation moves to the bottom. */
	@media (max-width: 760px) {
		.app {
			height: auto;
			min-height: 100dvh;
			overflow: visible;
		}
		.topbar {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: var(--space-2);
			padding-right: var(--space-2);
		}
		.topbar.scrolled {
			background: var(--md-surface-container);
		}
		.brand {
			padding-left: var(--space-4);
		}
		.brand-name {
			display: inline;
		}
		.top-search,
		.sidebar {
			display: none;
		}
		.mobile-search {
			display: inline-grid;
		}
		.layout {
			display: block;
			padding-bottom: calc(var(--bottom-nav-height) + env(safe-area-inset-bottom, 0px));
		}
		.main {
			min-height: calc(100dvh - var(--header-height) - var(--bottom-nav-height));
			margin: 0;
			overflow: visible;
			border-radius: var(--radius-lg) var(--radius-lg) 0 0;
		}

		.fab {
			position: fixed;
			right: calc(var(--space-4) + env(safe-area-inset-right, 0px));
			bottom: calc(var(--bottom-nav-height) + var(--space-4) + env(safe-area-inset-bottom, 0px));
			z-index: 44;
			display: grid;
			place-items: center;
			width: 56px;
			height: 56px;
			border-radius: var(--radius-lg);
			background: var(--md-primary-container);
			color: var(--md-on-primary-container);
			box-shadow: var(--md-elevation-3);
		}

		.bottom-nav {
			position: fixed;
			right: 0;
			bottom: 0;
			left: 0;
			z-index: 45;
			display: grid;
			grid-template-columns: repeat(4, minmax(0, 1fr));
			gap: 0;
			height: calc(var(--bottom-nav-height) + env(safe-area-inset-bottom, 0px));
			padding: 12px env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px)
				env(safe-area-inset-left, 0px);
			background: var(--md-background);
		}
		.bottom-nav .nav-item {
			flex-direction: column;
			justify-content: flex-start;
			gap: 4px;
			min-height: 56px;
			padding: 0 2px;
			border-radius: 0;
			font-size: 12px;
			text-align: center;
		}
		.bottom-nav .nav-item:hover,
		.bottom-nav .nav-item.active {
			background: transparent;
			color: var(--md-on-surface);
		}
		.bottom-nav .indicator {
			width: 64px;
			height: 32px;
			border-radius: var(--radius-full);
		}
		.bottom-nav .nav-item.active .indicator {
			background: var(--md-secondary-container);
			color: var(--md-on-secondary-container);
		}
		.bottom-nav .label {
			flex: none;
			max-width: 100%;
		}
		.bottom-nav .count {
			display: none;
		}
		.bottom-nav .dot-badge {
			display: block;
			left: 34px;
			top: 0;
		}

		.sheet-scrim {
			position: fixed;
			inset: 0;
			z-index: 60;
			display: block;
			background: var(--md-scrim);
		}
		.sheet {
			position: fixed;
			right: 0;
			bottom: 0;
			left: 0;
			z-index: 70;
			display: flex;
			flex-direction: column;
			gap: var(--space-2);
			max-height: 85dvh;
			padding: var(--space-4) var(--space-3) calc(env(safe-area-inset-bottom, 0px) + var(--space-3));
			overflow-y: auto;
			overscroll-behavior: contain;
			border-radius: var(--radius-xl) var(--radius-xl) 0 0;
			background: var(--md-surface-container-low);
			box-shadow: var(--md-elevation-3);
			animation: sheet-up 300ms var(--ease-emphasized);
		}
		.sheet nav + nav {
			padding-top: var(--space-2);
			border-top: 1px solid var(--md-outline-variant);
		}
		.sheet .nav-item {
			min-height: 48px;
		}
		.sheet-grip {
			flex: none;
			width: 32px;
			height: 4px;
			margin: 0 auto var(--space-2);
			border-radius: var(--radius-full);
			background: var(--md-outline);
		}
		.sheet-account {
			display: flex;
			align-items: center;
			gap: var(--space-3);
			padding: 0 var(--space-4) var(--space-3);
			border-bottom: 1px solid var(--md-outline-variant);
		}
		.sheet-account div {
			display: grid;
			min-width: 0;
		}
		.sheet-account strong,
		.sheet-account div span {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
		.sheet-account div span {
			color: var(--md-on-surface-variant);
			font-size: 12px;
		}
	}

	/* Writing is a task of its own: give it the whole phone screen so Send stays
	 * reachable above the keyboard. */
	@media (max-width: 760px) {
		.composing .bottom-nav {
			display: none;
		}
		.composing .layout {
			padding-bottom: 0;
		}
		.composing .main {
			min-height: calc(100dvh - var(--header-height));
		}
	}

	/* With the keyboard up, the viewport is short: hand the space to the field. */
	@media (max-width: 760px) {
		:global(.app:has(.main input:not([type='checkbox']):focus, .main textarea:focus) :is(.bottom-nav, .fab)) {
			display: none;
		}
	}

	@keyframes sheet-up {
		from {
			transform: translateY(100%);
		}
	}
</style>
