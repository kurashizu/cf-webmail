<script lang="ts">
	import AuthShell from '$lib/components/AuthShell.svelte';
	import { t } from '$lib/i18n';

	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale, key, params);

	const scopeKeys: Record<string, string> = {
		'mail.read': 'oauth.scopeRead',
		'mail.modify': 'oauth.scopeModify'
	};
	const clientLabel = $derived(data.clientName || tt('oauth.unknownClient'));
</script>

<svelte:head>
	<title>{tt('oauth.consentTitle')} · {tt('common.brandName')}</title>
</svelte:head>

<AuthShell
	title={tt('oauth.consentTitle')}
	subtitle={tt('oauth.consentSubtitle', { client: clientLabel, brand: tt('common.brandName') })}
>
	<!-- Plain POST (no use:enhance): the action answers with a redirect to
	     the client's own site, which client-side navigation can't follow. -->
	<form method="POST" class="form">
		<p class="meta">{tt('oauth.signedInAs', { email: data.email })}</p>

		<div class="perms">
			<span class="label">{tt('oauth.permissionsLabel')}</span>
			<ul>
				{#each data.scopes as scope (scope)}
					<li>{tt(scopeKeys[scope] ?? scope)}</li>
				{/each}
			</ul>
			<p class="note">{tt('oauth.cannotSend')}</p>
		</div>

		<p class="note">{tt('oauth.redirectNote', { host: data.redirectHost })}</p>
		<p class="warning">{tt('oauth.warning')}</p>

		<div class="actions">
			<button type="submit" name="decision" value="deny" class="btn">{tt('oauth.deny')}</button>
			<button type="submit" name="decision" value="allow" class="btn btn-primary">{tt('oauth.allow')}</button>
		</div>
	</form>
</AuthShell>

<style>
	.form { display: flex; flex-direction: column; gap: var(--space-4); }
	.meta { margin: 0; font-size: 13px; color: var(--text-secondary); }
	.perms {
		padding: var(--space-3) var(--space-4);
		border-radius: var(--radius-md);
		border: 1px solid var(--border);
	}
	.label {
		font-size: 12px;
		font-weight: 500;
		color: var(--text-secondary);
		letter-spacing: 0.05em;
		text-transform: uppercase;
	}
	ul { margin: var(--space-2) 0; padding-left: 1.2em; font-size: 14px; }
	.note { margin: 0; font-size: 13px; color: var(--text-secondary); }
	.warning {
		margin: 0;
		padding: var(--space-3);
		border-radius: var(--radius-md);
		background: var(--color-danger-subtle);
		border: 1px solid var(--color-danger-border);
		color: var(--color-danger);
		font-size: 13px;
	}
	.actions { display: flex; gap: var(--space-3); justify-content: flex-end; }
	.actions .btn { min-width: 96px; justify-content: center; padding: var(--space-3); font-weight: 600; }
</style>
