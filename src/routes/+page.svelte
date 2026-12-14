<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import type { PageData } from './$types';
	import { t } from '$lib/i18n';
	import LanguagePicker from '$lib/components/LanguagePicker.svelte';
	import BackgroundVideo from '$lib/components/BackgroundVideo.svelte';
	import BuildInfo from '$lib/components/BuildInfo.svelte';

	let { data }: { data: PageData } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale, key, params);

	/** Brand slogan — kept in English in every locale because the four letters
	 * K / R / S / Z are the brand mnemonic (matches `KRSZ Mail`). Each letter is
	 * rendered with .accent-letter so the brand colour repeats throughout. */
	const slogan = [
		{ letter: 'K', accent: true },
		{ text: 'eep ' },
		{ letter: 'R', accent: true },
		{ text: 'eachable, ' },
		{ letter: 'S', accent: true },
		{ text: 'tay ' },
		{ letter: 'Z', accent: true },
		{ text: 'ealous.' }
	];
</script>

<svelte:head>
	<title>{tt('landing.metaTitle', { brand: tt('common.brandName') })}</title>
	<meta name="description" content={tt('landing.metaDescription')} />
</svelte:head>

<main class="landing">
	<div class="stage">
		<div class="hero-backdrop" aria-hidden="true">
			<BackgroundVideo src="/video/space-station-orbiting.av1.mp4" opacity={0.4} />
		</div>
		<header>
			<nav aria-label={tt('nav.primary')}>
				<a href="/" class="brand" aria-label={tt('landing.signInAria', { brand: tt('common.brandName') })}>
					<img class="brand-mark" src="/brand-mark.svg" alt="" width="40" height="40" />
					<span class="brand-name">{tt('common.brandName')}</span>
				</a>
				<div class="nav-actions">
					<LanguagePicker locale={data.locale} variant="compact" />
					<ThemeToggle locale={data.locale} />
					<a href="/login" class="btn">{tt('landing.signInButton')}</a>
				</div>
			</nav>
		</header>

		<section class="hero">
			<div class="eyebrow">{tt('landing.eyebrow')}</div>
			<h1 class="slogan" aria-label="Keep Reachable, Stay Zealous">
				{#each slogan as token}
					{#if token.accent}<span class="accent-letter">{token.letter}</span>{:else}{token.text}{/if}
				{/each}
			</h1>
			<p class="lead">
				{tt('landing.lead')}<span class="address">@{data.domain}</span>{tt('landing.leadSuffix')}
			</p>
			<div class="actions">
				<a href="/register" class="btn btn-primary primary-action">{tt('landing.ctaInvitation')}</a>
			</div>
		</section>
	</div>

	<section class="principles" aria-label={tt('landing.principlesHeading', { brand: tt('common.brandName') })}>
		<div>
			<span class="principle-icon" aria-hidden="true"><Icon name="public" size={24} /></span>
			<h2>{tt('landing.principle1Title')}</h2>
			<p>{tt('landing.principle1Body')}</p>
		</div>
		<div>
			<span class="principle-icon" aria-hidden="true"><Icon name="notifications_off" size={24} /></span>
			<h2>{tt('landing.principle2Title')}</h2>
			<p>{tt('landing.principle2Body')}</p>
		</div>
		<div>
			<span class="principle-icon" aria-hidden="true"><Icon name="dns" size={24} /></span>
			<h2>{tt('landing.principle3Title')}</h2>
			<p>{tt('landing.principle3Body', { brand: tt('common.brandName') })}</p>
		</div>
	</section>

	<footer>
		<span>{tt('landing.footerCopyright', { brand: tt('common.brandName') })}</span>
		<span class="footer-right">
			<a href="/api-docs">API</a> · krsz.in
			<BuildInfo />
		</span>
	</footer>
</main>

<style>
	:global(body) { background: var(--bg-primary); }
	.brand-mark { width: 36px; height: 36px; border-radius: var(--radius-sm); }
	.landing { position: relative; min-height: 100vh; overflow: hidden; display: flex; flex-direction: column; isolation: isolate; }
	header { padding: 0 var(--space-6); }
	nav { width: min(1120px, 100%); height: 88px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; }
	.brand { display: inline-flex; align-items: center; gap: 11px; color: var(--text-primary); }
	.brand:hover { color: var(--text-primary); }
	.brand-name { font-size: 15px; font-weight: 700; }
	.nav-actions { display: flex; align-items: center; gap: var(--space-3); }
	.hero { width: min(820px, calc(100% - 48px)); margin: auto; padding: 96px 0 112px; text-align: center; }
	.eyebrow { margin-bottom: 25px; color: var(--accent); font-size: 14px; font-weight: 500; }
	.slogan {
		margin: 0;
		font-size: clamp(48px, 7.4vw, 84px);
		line-height: 1.02;
		font-weight: 700;
	}
	.accent-letter {
		color: var(--accent);
		font-family: var(--font-mono);
		font-weight: 700;
	}
	.lead { max-width: 560px; margin: 30px auto 0; color: var(--text-secondary); font-size: 17px; line-height: 1.65; }
	.address { color: var(--text-primary); font-weight: 600; }
	.actions { margin-top: 37px; display: flex; align-items: center; justify-content: center; gap: 12px; }
	
	footer { width: min(1120px, calc(100% - 48px)); margin: 0 auto; padding: 23px 0 28px; border-top: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: var(--space-4); color: var(--text-secondary); font-size: 12px; flex-wrap: wrap; }
	.footer-right { display: inline-flex; align-items: center; gap: var(--space-3); }
	@media (max-width: 680px) {
		nav { height: 72px; }
		.hero { width: min(100% - 32px, 560px); padding: 78px 0 90px; }
		.slogan { font-size: clamp(42px, 13vw, 60px); }
		.lead { font-size: 15px; }
		.actions { flex-direction: column; }
		.primary-action { width: min(100%, 300px); }
		.principles { width: min(100% - 32px, 480px); grid-template-columns: 1fr; }
		footer { width: calc(100% - 40px); }
	}

	.landing {
		padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px)
			env(safe-area-inset-left, 0px);
	}
	.nav-actions {
		gap: var(--space-1);
	}
	.nav-actions .btn {
		margin-left: var(--space-2);
		white-space: nowrap;
	}
	.brand-name {
		font-size: 20px;
		font-weight: 400;
	}
	.slogan {
		font-weight: 400;
	}
	.accent-letter {
		font-family: inherit;
		font-weight: 500;
	}
	.primary-action {
		min-height: 48px;
		padding: 0 var(--space-8);
	}
	@media (max-width: 420px) {
		.brand-name {
			display: none;
		}
	}
	/* The footage is space-black, so the header and hero stay in the dark scheme
	 * whatever the theme; everything below follows the theme. */
	.stage {
		position: relative;
		display: flex;
		flex: 1 0 auto;
		flex-direction: column;
		margin-bottom: var(--space-4);
		color-scheme: dark;
		color: var(--md-on-surface);
		isolation: isolate;
	}
	.hero-backdrop {
		position: absolute;
		inset: 0;
		z-index: -1;
		overflow: hidden;
		border-radius: 0 0 var(--radius-xl) var(--radius-xl);
		background: var(--md-background);
		pointer-events: none;
	}
	.hero-backdrop :global(.bg-video) {
		mask-image: linear-gradient(to bottom, black 55%, transparent);
	}
	.principles {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: var(--space-4);
		width: min(1040px, calc(100% - 48px));
		margin: 0 auto;
		padding: var(--space-4) 0 var(--space-12);
	}
	.principles > div {
		padding: var(--space-6);
		border-radius: var(--radius-md);
		background: var(--md-surface-container);
	}
	.principle-icon {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border-radius: 50%;
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.principles h2 {
		margin: var(--space-4) 0 var(--space-2);
		font-size: 22px;
		font-weight: 400;
		line-height: 28px;
	}
	.principles p {
		margin: 0;
		color: var(--md-on-surface-variant);
		font-size: 14px;
		line-height: 20px;
	}
	@media (max-width: 680px) {
		.principles {
			grid-template-columns: 1fr;
		}
	}
</style>