<script lang="ts">
	import { ICONS, type IconName } from './icons';

	let { name, size = 20, class: className = '' }: { name: IconName; size?: number; class?: string } =
		$props();
</script>

<svg class="icon {className}" width={size} height={size} viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true">
	<path d={ICONS[name]} />
</svg>

<style>
	.icon {
		flex: none;
	}
</style>
