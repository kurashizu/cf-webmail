<script lang="ts">
	import { toastStore, type ToastEntry } from '$lib/toast';
	import Icon from './Icon.svelte';

	let toasts: ToastEntry[] = $state([]);
	toastStore.subscribe((value) => {
		toasts = value;
	});

	const ICON = { success: 'check_circle', error: 'error', warning: 'warning', info: 'info' } as const;
</script>

<div class="snackbar-stack" role="status" aria-live="polite" aria-relevant="additions removals">
	{#each toasts as item (item.id)}
		<div class="snackbar {item.kind}" class:leaving={item.leaving} role="alert">
			<Icon name={ICON[item.kind]} />
			<span class="message">{item.message}</span>
			{#if item.action}
				<button
					class="action"
					type="button"
					onclick={() => {
						item.action!.onclick();
						toastStore.dismiss(item.id);
					}}>{item.action.label}</button
				>
			{/if}
			<button class="close" type="button" onclick={() => toastStore.dismiss(item.id)} aria-label="Dismiss">
				<Icon name="close" size={18} />
			</button>
		</div>
	{/each}
</div>

<style>
	.snackbar-stack {
		position: fixed;
		bottom: var(--space-6);
		left: var(--space-6);
		z-index: var(--toast-z);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: min(420px, calc(100% - 48px));
		pointer-events: none;
	}
	.snackbar {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: 48px;
		padding: var(--space-1) var(--space-2) var(--space-1) var(--space-4);
		border-radius: var(--radius-xs);
		background: var(--md-inverse-surface);
		color: var(--md-inverse-on-surface);
		box-shadow: var(--md-elevation-3);
		pointer-events: auto;
		animation: snackbar-in 250ms var(--ease-emphasized);
		transition:
			opacity 200ms ease,
			transform 200ms ease;
	}
	.snackbar.leaving {
		opacity: 0;
		transform: translateY(12px);
	}
	.message {
		flex: 1;
		padding: var(--space-2) 0;
	}
	.action {
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-full);
		color: var(--md-inverse-primary);
		font-weight: 500;
		white-space: nowrap;
	}
	.close {
		display: grid;
		place-items: center;
		flex: none;
		width: 36px;
		height: 36px;
		border-radius: 50%;
	}
	@keyframes snackbar-in {
		from {
			opacity: 0;
			transform: translateY(16px);
		}
	}
	@media (max-width: 760px) {
		.snackbar-stack {
			right: var(--space-3);
			bottom: calc(var(--bottom-nav-height) + var(--space-3) + env(safe-area-inset-bottom, 0px));
			left: var(--space-3);
			width: auto;
		}
	}
</style>
