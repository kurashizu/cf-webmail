<script lang="ts">
	import { t, type Locale } from '$lib/i18n';
	import { themeMode, type ThemeMode } from '$lib/theme';
	import Icon from './Icon.svelte';

	let { locale }: { locale: Locale } = $props();

	const ORDER: ThemeMode[] = ['system', 'light', 'dark'];
	const ICON = { system: 'brightness_auto', light: 'light_mode', dark: 'dark_mode' } as const;

	const label = $derived(`${t(locale, 'theme.toggleAria')}: ${t(locale, `theme.${$themeMode}`)}`);

	function cycle() {
		themeMode.choose(ORDER[(ORDER.indexOf($themeMode) + 1) % ORDER.length]);
	}
</script>

<button type="button" class="icon-btn" onclick={cycle} aria-label={label} title={label}>
	<Icon name={ICON[$themeMode]} />
</button>
