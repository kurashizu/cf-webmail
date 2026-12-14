<script lang="ts">
	import ThemeToggle from './ThemeToggle.svelte';
	import { page } from '$app/state';
	import type { Locale } from '$lib/i18n';
	import type { Snippet } from 'svelte';
	import BackgroundVideo from '$lib/components/BackgroundVideo.svelte';
	import BuildInfo from '$lib/components/BuildInfo.svelte';
	let { children, title, subtitle, footer }: {
		children: Snippet;
		title: string;
		subtitle?: string;
		footer?: Snippet;
	} = $props();
</script>

<div class="auth-page">
	<BackgroundVideo src="/video/space-station-orbiting.av1.mp4" opacity={0.4} />

	<header>
		<a href="/" class="brand">
			<img class="logo-mark" src="/brand-mark.svg" alt="" width="40" height="40" />
			<span class="brand-name">KRSZ Mail</span>
		</a>
		<ThemeToggle locale={page.data.locale as Locale} />
	</header>

	<main>
		<div class="auth-card">
			<h1>{title}</h1>
			{#if subtitle}<p class="subtitle">{subtitle}</p>{/if}
			{@render children?.()}
		</div>

		<footer>
			{#if footer}
				{@render footer()}
			{:else}
				<p>Hosted on Cloudflare · powered by Email Service</p>
			{/if}
			<BuildInfo />
		</footer>
	</main>
</div>

<style>
	.auth-page {
		position: relative;
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-height: 100dvh;
		padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px)
			env(safe-area-inset-left, 0px);
		overflow: hidden;
		isolation: isolate;
		/* Dark around the card whatever the theme: the footage is space-black. */
		color-scheme: dark;
		color: var(--md-on-surface);
		background: var(--md-background);
	}
	/* Overscroll shows the body, so it has to match the page. */
	:global(body:has(.auth-page)) {
		color-scheme: dark;
	}
	:global(.auth-page .bg-video) {
		position: fixed;
		z-index: -1;
	}
	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--space-4) var(--space-6);
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
	}
	.logo-mark {
		width: 36px;
		height: 36px;
		border-radius: var(--radius-sm);
	}
	.brand-name {
		font-size: 20px;
	}
	main {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-6);
		padding: var(--space-4) var(--space-4) var(--space-6);
	}
	.auth-card {
		width: 100%;
		max-width: 448px;
		padding: var(--space-10) var(--space-8) var(--space-8);
		border-radius: var(--radius-xl);
		background: var(--md-panel);
		color-scheme: var(--page-scheme);
		color: var(--md-on-surface);
	}
	h1 {
		margin: 0 0 var(--space-2);
		font-size: 28px;
		font-weight: 400;
		text-align: center;
	}
	.subtitle {
		margin: 0 0 var(--space-6);
		color: var(--md-on-surface-variant);
		text-align: center;
	}
	footer {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		max-width: 448px;
		color: var(--md-on-surface-variant);
		font-size: 12px;
		text-align: center;
	}
	@media (max-width: 480px) {
		.auth-card {
			padding: var(--space-6) var(--space-5);
		}
	}
</style>
