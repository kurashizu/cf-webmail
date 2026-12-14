<script lang="ts">
	import { page } from '$app/state';
	import Icon from '$lib/components/Icon.svelte';
	import { t, type Locale } from '$lib/i18n';

	const locale = $derived((page.data.locale ?? 'en') as Locale);
	const notFound = $derived(page.status === 404);
	const title = $derived(t(locale, notFound ? 'error.notFoundTitle' : 'error.title'));
</script>

<svelte:head><title>{page.status} · {t(locale, 'common.brandName')}</title></svelte:head>

<main class="empty error-page">
	<div class="empty-icon" aria-hidden="true"><Icon name={notFound ? 'search' : 'error'} size={32} /></div>
	<p class="status">{page.status}</p>
	<h2>{title}</h2>
	<p>{notFound ? t(locale, 'error.notFoundBody') : page.error?.message || t(locale, 'common.error')}</p>
	<div class="actions">
		{#if !notFound}
			<button type="button" class="btn" onclick={() => location.reload()}>{t(locale, 'common.retry')}</button>
		{/if}
		<a class="btn btn-primary" href="/inbox">{t(locale, 'nav.inbox')}</a>
	</div>
</main>

<style>
	.error-page {
		min-height: 100vh;
		min-height: 100dvh;
		align-content: center;
	}
	.status {
		font-size: 45px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-2);
		margin-top: var(--space-6);
	}
</style>
