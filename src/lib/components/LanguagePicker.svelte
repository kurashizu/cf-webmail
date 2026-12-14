<script lang="ts">
	import { LOCALES, LOCALE_LABELS, setLocale, type Locale } from '$lib/i18n';
	import Icon from './Icon.svelte';

	interface Props {
		locale: Locale;
		variant?: 'inline' | 'compact';
	}
	let { locale, variant = 'inline' }: Props = $props();

	let busy = $state(false);

	async function onChange(event: Event) {
		const value = (event.currentTarget as HTMLSelectElement).value;
		if (!value || value === locale) return;
		busy = true;
		try {
			await setLocale(value as Locale);
		} catch {
			busy = false;
		}
	}
</script>

<label class="picker" class:compact={variant === 'compact'} class:busy title={LOCALE_LABELS[locale]}>
	<Icon name="translate" />
	{#if variant === 'inline'}<span aria-hidden="true">{LOCALE_LABELS[locale]}</span>{/if}
	<select value={locale} onchange={onChange} disabled={busy} aria-label="Language">
		{#each LOCALES as code (code)}
			<option value={code}>{LOCALE_LABELS[code]}</option>
		{/each}
	</select>
</label>

<style>
	.picker {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		gap: var(--space-2);
		min-height: 40px;
		padding: 0 var(--space-4);
		border-radius: var(--radius-full);
		color: var(--md-on-surface-variant);
		font-weight: 500;
		cursor: pointer;
	}
	.picker.compact {
		width: 40px;
		padding: 0;
	}
	.picker:hover {
		background: var(--md-hover);
		color: var(--md-on-surface);
	}
	.picker:focus-within {
		outline: 2px solid var(--md-primary);
	}
	.picker.busy {
		opacity: 0.38;
		pointer-events: none;
	}
	select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
		appearance: none;
	}
</style>
