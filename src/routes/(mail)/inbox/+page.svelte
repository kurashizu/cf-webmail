<script lang="ts">
	import { onMount } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { formatDate } from '$lib/format';
	import Icon from '$lib/components/Icon.svelte';
	import MessageRow from '$lib/components/MessageRow.svelte';
	import StorageBanner from '$lib/components/StorageBanner.svelte';
	import { toastStore } from '$lib/toast';
	import Pager from '$lib/components/Pager.svelte';
	import { t, type Locale } from '$lib/i18n';

	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	let messages = $state<any[]>([]);
	let busy = $state<Set<string>>(new Set());
	let actionError = $state('');
	let refreshing = $state(false);
	let lastUpdated = $state<Date | null>(null);
	let newMessageCount = $state(0);
	let previousIds = new Set<string>();
	let currentPage = 0;
	let selected = $state<Set<string>>(new Set());
	let bulkBusy = $state(false);
	let selectAllInput = $state<HTMLInputElement | null>(null);
	let markAllReadBusy = $state(false);

	const allSelected = $derived(messages.length > 0 && selected.size === messages.length);
	const partiallySelected = $derived(selected.size > 0 && selected.size < messages.length);

	async function markAllRead() {
		if (markAllReadBusy) return;
		markAllReadBusy = true;
		try {
			const ids = messages.filter((m) => isUnread(m)).map((m) => m.id);
			if (!ids.length) {
				toastStore.info(tt('toast.markAllRead.allRead'));
				return;
			}
			const response = await fetch('/api/messages/bulk', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ids, action: 'read' })
			});
			if (!response.ok) throw new Error();
			messages = messages.map((m) => ({
				...m,
				flags: m.flags.includes('\\Seen') ? m.flags : [...m.flags, '\\Seen']
			}));
			selected = new Set();
			await invalidate('/inbox');
			toastStore.success(tt('toast.markAllRead.success', { count: ids.length }));
		} catch {
			toastStore.error(tt('toast.markAllRead.error'));
		} finally {
			markAllReadBusy = false;
		}
	}

	async function refreshInbox(manual = false) {
		if (refreshing) return;
		if (data.pagination.page !== 1) return;
		if (!manual && document.visibilityState !== 'visible') return;
		refreshing = true;
		if (manual) actionError = '';
		try {
			const resp = await fetch(`/api/inbox?page=${data.pagination.page}`);
			if (!resp.ok) throw new Error();
			const fresh = (await resp.json()) as { messages: any[] };
			if (fresh && Array.isArray(fresh.messages)) {
				const incoming = fresh.messages.filter(
					(m: any) => previousIds.size > 0 && !previousIds.has(m.id)
				);
				if (incoming.length) newMessageCount += incoming.length;
				previousIds = new Set(fresh.messages.map((m: any) => m.id));
				messages = fresh.messages.map((m: any) => ({ ...m, flags: [...m.flags] }));
				selected = new Set();
			}
			lastUpdated = new Date();
			if (manual) toastStore.success(tt('toast.inbox.refreshed'));
		} catch {
			if (manual) toastStore.error(tt('toast.inbox.refreshError'));
		} finally {
			refreshing = false;
		}
	}

	onMount(() => {
		lastUpdated = new Date();
		const timer = window.setInterval(() => refreshInbox(), 10_000);
		const onVisible = () => {
			if (document.visibilityState === 'visible') refreshInbox();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	$effect(() => {
		const source = data.messages;
		if (data.pagination.page !== currentPage) {
			currentPage = data.pagination.page;
			previousIds = new Set(source.map((message: any) => message.id));
		}
		messages = source.map((message: any) => ({ ...message, flags: [...message.flags] }));
		selected = new Set();
	});

	$effect(() => {
		if (selectAllInput) selectAllInput.indeterminate = partiallySelected;
	});

	function toggleSelected(id: string) {
		const next = new Set(selected);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selected = next;
	}

	function toggleAll() {
		selected = allSelected ? new Set() : new Set(messages.map((message) => message.id));
	}

	async function bulkAction(action: string, folder?: string) {
		if (!selected.size || bulkBusy) return;
		bulkBusy = true;
		actionError = '';
		try {
			const response = await fetch('/api/messages/bulk', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ids: [...selected], action, folder })
			});
			if (!response.ok)
				throw new Error(
					((await response.json().catch(() => ({}))) as { message?: string }).message ||
						tt('toast.bulk.error')
				);
			if (action === 'move')
				messages = messages.filter((message) => !selected.has(message.id));
			else
				messages = messages.map((message) =>
					selected.has(message.id)
						? { ...message, flags: updateLocalFlags(message.flags, action) }
						: message
				);
			selected = new Set();
			await invalidate('/inbox');
		} catch (error) {
			actionError = error instanceof Error ? error.message : tt('toast.bulk.error');
		} finally {
			bulkBusy = false;
		}
	}

	function updateLocalFlags(flags: string[], action: string) {
		const flag = action === 'read' || action === 'unread' ? '\\Seen' : '\\Flagged';
		const enabled = action === 'read' || action === 'star';
		return enabled
			? flags.includes(flag)
				? flags
				: [...flags, flag]
			: flags.filter((item) => item !== flag);
	}
	function isUnread(message: any) {
		return !message.flags.includes('\\Seen');
	}
	function isStarred(message: any) {
		return message.flags.includes('\\Flagged');
	}

	function setBusy(id: string, value: boolean) {
		const next = new Set(busy);
		if (value) next.add(id);
		else next.delete(id);
		busy = next;
	}

	async function toggleStar(message: any) {
		if (busy.has(message.id)) return;
		setBusy(message.id, true);
		actionError = '';
		try {
			const response = await fetch(`/api/messages/${message.id}/star`, { method: 'POST' });
			if (!response.ok) throw new Error();
			const result = (await response.json()) as { flags: string[] };
			message.flags = result.flags;
			await invalidate('/inbox');
		} catch {
			actionError = tt('toast.message.error');
		} finally {
			setBusy(message.id, false);
		}
	}

	async function toggleRead(message: any) {
		if (busy.has(message.id)) return;
		setBusy(message.id, true);
		actionError = '';
		try {
			const response = await fetch(`/api/messages/${message.id}/read`, {
				method: isUnread(message) ? 'POST' : 'DELETE'
			});
			if (!response.ok) throw new Error();
			const result = (await response.json()) as { flags: string[] };
			message.flags = result.flags;
			await invalidate('/inbox');
		} catch {
			actionError = tt('toast.message.error');
		} finally {
			setBusy(message.id, false);
		}
	}

	async function moveToTrash(message: any) {
		if (busy.has(message.id)) return;
		setBusy(message.id, true);
		actionError = '';
		try {
			const response = await fetch(`/api/messages/${message.id}/move`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ folder: 'Trash' })
			});
			if (!response.ok) throw new Error();
			messages = messages.filter((item) => item.id !== message.id);
			await invalidate('/inbox');
			toastStore.info(tt('toast.message.movedToTrash'));
		} catch {
			toastStore.error(tt('toast.message.moveToTrashError'));
		} finally {
			setBusy(message.id, false);
		}
	}

</script>

<svelte:head>
	<title>{tt('inbox.title')} · {tt('common.brandName')}</title>
</svelte:head>

<section class="mail-page">
	<div class="list-toolbar">
		{#if messages.length > 0}
			<label class="select-all" title={tt('inbox.selectAll')}>
				<input bind:this={selectAllInput} type="checkbox" checked={allSelected} onchange={toggleAll} aria-label={tt('inbox.selectAll')} />
			</label>
		{/if}
		{#if selected.size > 0}
			<h1>{tt('inbox.selectedCount', { count: selected.size })}</h1>
			<span class="spacer"></span>
			<button class="icon-btn" data-action="mark-read" disabled={bulkBusy} onclick={() => bulkAction('read')} title={tt('inbox.markAsRead')} aria-label={tt('inbox.markAsRead')}><Icon name="mark_email_read" /></button>
			<button class="icon-btn" data-action="mark-unread" disabled={bulkBusy} onclick={() => bulkAction('unread')} title={tt('message.markUnread')} aria-label={tt('message.markUnread')}><Icon name="mark_email_unread" /></button>
			<button class="icon-btn" data-action="star" disabled={bulkBusy} onclick={() => bulkAction('star')} title={tt('inbox.addStar')} aria-label={tt('inbox.addStar')}><Icon name="star_fill" /></button>
			<button class="icon-btn" data-action="unstar" disabled={bulkBusy} onclick={() => bulkAction('unstar')} title={tt('inbox.removeStar')} aria-label={tt('inbox.removeStar')}><Icon name="star" /></button>
			<button class="icon-btn" data-action="trash" disabled={bulkBusy} onclick={() => bulkAction('move', 'Trash')} title={tt('inbox.moveToTrash')} aria-label={tt('inbox.moveToTrash')}><Icon name="delete" /></button>
		{:else}
			<h1>{tt('inbox.title')}</h1>
			<span class="spacer"></span>
			<span
				class="sync-status"
				title={lastUpdated ? tt('inbox.lastUpdated', { time: lastUpdated.toLocaleTimeString() }) : tt('inbox.checkingMail')}
			>
				<span class="dot" class:syncing={refreshing}></span>{refreshing ? tt('inbox.checking') : tt('inbox.live')}
			</span>
			<span class="meta-text">{tt('common.messageCount', { count: messages.length })}</span>
			<button class="icon-btn" type="button" onclick={() => refreshInbox(true)} disabled={refreshing} aria-label={tt('inbox.refreshAria')} title={tt('inbox.refreshAria')}>
				<Icon name="refresh" class={refreshing ? 'spin' : ''} />
			</button>
			<button class="icon-btn" type="button" onclick={markAllRead} disabled={markAllReadBusy} title={tt('inbox.markAllRead')} aria-label={tt('inbox.markAllReadAria')}>
				<Icon name="drafts" />
			</button>
		{/if}
	</div>

	<StorageBanner locale={data.locale as Locale} />

	{#if newMessageCount > 0}
		<button class="new-mail alert success mail-banner" type="button" onclick={() => (newMessageCount = 0)}>
			<Icon name="mail" />
			{tt('inbox.newMessages', { count: newMessageCount })}
			<span>{tt('common.dismiss')}</span>
		</button>
	{/if}

	{#if actionError}<div class="alert error mail-banner" role="alert">{actionError}</div>{/if}

	{#if messages.length === 0}
		<div class="empty">
			<div class="empty-icon" aria-hidden="true"><Icon name="inbox" size={32} /></div>
			<h2>{tt('inbox.empty.title')}</h2>
			<p>{tt('inbox.empty.bodyBefore')}<code>{data.userEmail}</code>{tt('inbox.empty.bodyAfter')}</p>
		</div>
	{:else}
		<ul class="message-list" aria-label={tt('inbox.title')}>
			{#each messages as message (message.id)}
				<MessageRow
					href={`/inbox/${message.id}`}
					linkLabel={`Open ${message.subject}`}
					avatarName={message.fromName || message.fromAddr}
					sender={message.fromName || message.fromAddr || tt('inbox.unknownSender')}
					subject={message.subject}
					preview={message.preview || tt('inbox.noPreview')}
					time={formatDate(message.receivedAt)}
					unread={isUnread(message)}
					selected={selected.has(message.id)}
					onSelect={() => toggleSelected(message.id)}
					attachmentLabel={message.hasAttachments ? tt('inbox.hasAttachments') : ''}
				>
					{#snippet actions()}
						<button
							class="icon-btn secondary"
							type="button"
							disabled={busy.has(message.id)}
							onclick={() => toggleRead(message)}
							aria-label={isUnread(message) ? tt('inbox.markAsRead') : tt('inbox.markAsUnread')}
							title={isUnread(message) ? tt('inbox.markAsRead') : tt('inbox.markAsUnread')}
							data-action="mark-unread"
						><Icon name={isUnread(message) ? 'mark_email_read' : 'mark_email_unread'} /></button>
						<button
							class="icon-btn secondary"
							type="button"
							disabled={busy.has(message.id)}
							onclick={() => moveToTrash(message)}
							aria-label={tt('inbox.moveToTrash')}
							title={tt('inbox.moveToTrash')}
							data-action="trash"
						><Icon name="delete" /></button>
						<button
							class="icon-btn star-btn"
							class:on={isStarred(message)}
							type="button"
							disabled={busy.has(message.id)}
							onclick={() => toggleStar(message)}
							aria-label={isStarred(message) ? tt('inbox.removeStar') : tt('inbox.addStar')}
							title={isStarred(message) ? tt('inbox.removeStar') : tt('inbox.addStar')}
							data-action="star"
						><Icon name={isStarred(message) ? 'star_fill' : 'star'} /></button>
					{/snippet}
				</MessageRow>
			{/each}
		</ul>
	{/if}

	<Pager page={data.pagination.page} totalPages={data.pagination.totalPages} baseHref="/inbox" nextCursor={data.pagination.nextCursor} prevCursor={data.pagination.prevCursor} />
</section>

<style>
	.sync-status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--md-on-surface-variant);
		font-size: 12px;
		white-space: nowrap;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--color-success);
	}
	.dot.syncing {
		background: var(--md-primary);
	}
	.new-mail {
		align-items: center;
		text-align: left;
	}
	.new-mail span {
		margin-left: auto;
		font-weight: 500;
	}
	button.new-mail {
		width: calc(100% - var(--space-8));
	}
	.star-btn.on {
		color: var(--color-star);
	}
	@media (max-width: 480px) {
		.sync-status {
			display: none;
		}
	}
</style>
