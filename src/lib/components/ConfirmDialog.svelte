<script lang="ts">
	import { confirmRequest } from '$lib/confirm';

	let dialog = $state<HTMLDialogElement | null>(null);

	$effect(() => {
		if ($confirmRequest && dialog && !dialog.open) dialog.showModal();
	});

	function finish(confirmed: boolean) {
		const request = $confirmRequest;
		confirmRequest.set(null);
		dialog?.close();
		request?.resolve(confirmed);
	}
</script>

<dialog
	bind:this={dialog}
	oncancel={(event) => {
		event.preventDefault();
		finish(false);
	}}
	aria-labelledby="confirm-title"
>
	{#if $confirmRequest}
		<h2 id="confirm-title">{$confirmRequest.title}</h2>
		{#if $confirmRequest.body}<p>{$confirmRequest.body}</p>{/if}
		<div class="actions">
			<button type="button" class="btn btn-text" onclick={() => finish(false)}>{$confirmRequest.cancelLabel}</button>
			<button type="button" class="btn btn-text" class:danger={$confirmRequest.danger} onclick={() => finish(true)}>
				{$confirmRequest.confirmLabel}
			</button>
		</div>
	{/if}
</dialog>

<style>
	dialog {
		width: min(400px, calc(100% - 48px));
		padding: var(--space-6);
		border: 0;
		border-radius: var(--radius-xl);
		background: var(--md-surface-container-high);
		color: var(--md-on-surface);
		box-shadow: var(--md-elevation-3);
	}
	dialog::backdrop {
		background: var(--md-scrim);
	}
	h2 {
		margin: 0 0 var(--space-4);
		font-size: 22px;
		font-weight: 400;
		line-height: 1.3;
	}
	p {
		margin: 0;
		color: var(--md-on-surface-variant);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
		margin-top: var(--space-6);
	}
</style>
