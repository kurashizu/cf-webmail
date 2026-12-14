<script lang="ts">
	/** Near-quota warning shown above the mail lists; refreshes once a minute. */
	import { onMount } from 'svelte';
	import { t, type Locale } from '$lib/i18n';
	import Icon from './Icon.svelte';

	let { locale }: { locale: Locale } = $props();
	const tt = (key: string) => t(locale, key);

	let storage = $state<{ used_bytes: number; quota_bytes: number; message_count: number; quota_messages: number } | null>(null);
	let dismissed = $state(false);

	const level = $derived.by(() => {
		if (!storage) return null;
		const qBytes = Number(storage.quota_bytes || 0);
		const qMessages = Number(storage.quota_messages || 0);
		const bytesRatio = qBytes > 0 ? Number(storage.used_bytes || 0) / qBytes : 0;
		const messagesRatio = qMessages > 0 ? Number(storage.message_count || 0) / qMessages : 0;
		const ratio = Math.max(bytesRatio, messagesRatio);
		if (ratio >= 0.95) return 'critical';
		if (ratio >= 0.85) return 'high';
		return null;
	});

	const formatMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

	const quotaText = $derived.by(() => {
		if (!storage) return '';
		const used = formatMB(Number(storage.used_bytes || 0));
		const total = storage.quota_bytes ? formatMB(storage.quota_bytes) : tt('settings.storageQuotaUnlimited');
		const count = Number(storage.message_count || 0).toLocaleString();
		const countLimit = storage.quota_messages ? storage.quota_messages.toLocaleString() : '∞';
		return `${used} / ${total} · ${count} / ${countLimit}`;
	});

	async function load() {
		try {
			const response = await fetch('/api/storage', { headers: { accept: 'application/json' } });
			if (response.ok) storage = await response.json();
		} catch {
			/* silent */
		}
	}

	onMount(() => {
		load();
		const timer = window.setInterval(load, 60_000);
		return () => window.clearInterval(timer);
	});
</script>

{#if level && !dismissed}
	<div class="alert mail-banner" class:warn={level === 'high'} class:error={level === 'critical'} role="status">
		<Icon name="warning" />
		<div>
			<strong>{level === 'critical' ? tt('mail.storageCritical') : tt('mail.storageHigh')}</strong>
			<span>{quotaText}</span>
		</div>
		<a class="btn btn-text" href="/settings#storage">{tt('common.manage')}</a>
		<button class="icon-btn" type="button" aria-label={tt('common.dismiss')} onclick={() => (dismissed = true)}>
			<Icon name="close" />
		</button>
	</div>
{/if}

<style>
	.alert {
		align-items: center;
	}
	div div {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	span {
		font-size: 12px;
	}
	a.btn,
	button {
		color: inherit;
	}
</style>
