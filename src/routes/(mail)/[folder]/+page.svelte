<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { formatDate } from '$lib/format';
	import { confirmDialog } from '$lib/confirm';
	import Icon from '$lib/components/Icon.svelte';
	import MessageRow from '$lib/components/MessageRow.svelte';
	import StorageBanner from '$lib/components/StorageBanner.svelte';
	import { toastStore } from '$lib/toast';
	import Pager from '$lib/components/Pager.svelte';
	import { t, type Locale } from '$lib/i18n';

	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	const FOLDER_KEY: Record<string, string> = {
		INBOX: 'nav.inbox',
		Starred: 'nav.starred',
		Sent: 'nav.sent',
		Drafts: 'nav.drafts',
		Trash: 'nav.trash'
	};
	function folderLabel(name: string): string {
		const key = FOLDER_KEY[name];
		return key ? tt(key) : name;
	}

	let messages = $state<any[]>([]);
	let emptying = $state(false);
	let actionError = $state('');
	let selected = $state<Set<string>>(new Set());
	let bulkBusy = $state(false);
	let selectAllInput = $state<HTMLInputElement | null>(null);

	const allSelected = $derived(messages.length > 0 && selected.size === messages.length);
	const partiallySelected = $derived(selected.size > 0 && selected.size < messages.length);

	$effect(() => {
		const source = data.messages;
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
	function updateFlags(flags: string[], action: string) {
		const flag = action === 'read' || action === 'unread' ? '\\Seen' : '\\Flagged';
		const on = action === 'read' || action === 'star';
		return on
			? flags.includes(flag)
				? flags
				: [...flags, flag]
			: flags.filter((item) => item !== flag);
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
			if (action === 'move' || (data.folder === 'Starred' && action === 'unstar'))
				messages = messages.filter((message) => !selected.has(message.id));
			else
				messages = messages.map((message) =>
					selected.has(message.id)
						? { ...message, flags: updateFlags(message.flags, action) }
						: message
				);
			selected = new Set();
			await invalidateAll();
		} catch (error) {
			actionError = error instanceof Error ? error.message : tt('toast.bulk.error');
		} finally {
			bulkBusy = false;
		}
	}
	async function emptyTrash() {
		if (emptying || messages.length === 0) return;
		const confirmed = await confirmDialog({
			title: tt('folder.emptyTrash'),
			body: tt('folder.emptyConfirm', { count: messages.length }),
			confirmLabel: tt('folder.emptyTrash'),
			cancelLabel: tt('common.cancel'),
			danger: true
		});
		if (!confirmed) return;
		emptying = true;
		actionError = '';
		try {
			const response = await fetch('/api/trash', { method: 'DELETE' });
			if (!response.ok) throw new Error();
			messages = [];
			await invalidateAll();
			toastStore.success(tt('toast.trash.emptied'));
		} catch {
			toastStore.error(tt('toast.trash.error'));
		} finally {
			emptying = false;
		}
	}

	function addressLabel(message: any) {
		if (message.direction !== 'outbound')
			return message.fromName || message.fromAddr || tt('inbox.unknownSender');
		const recipients = message.to || [];
		if (!recipients.length) return tt('inbox.noRecipients');
		const first = recipients[0];
		const label = first.name || first.addr || tt('inbox.unknownRecipient');
		return recipients.length > 1 ? `${label} +${recipients.length - 1}` : label;
	}

	function messageHref(message: any) {
		if (data.folderSlug === 'drafts') return `/compose?draft=${message.id}`;
		if (data.folderSlug !== 'starred') return `/${data.folderSlug}/${message.id}`;
		const original = message.folder === 'INBOX' ? 'inbox' : String(message.folder).toLowerCase();
		return `/${original}/${message.id}`;
	}
</script>

<svelte:head>
	<title>{folderLabel(data.folder)} · {tt('common.brandName')}</title>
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
			<button
				class="icon-btn"
				data-action="trash"
				disabled={bulkBusy}
				onclick={() => bulkAction('move', data.folder === 'Trash' ? 'INBOX' : 'Trash')}
				title={data.folder === 'Trash' ? tt('folder.moveToInbox') : tt('folder.moveToTrash')}
				aria-label={data.folder === 'Trash' ? tt('folder.moveToInbox') : tt('folder.moveToTrash')}
			><Icon name={data.folder === 'Trash' ? 'restore_from_trash' : 'delete'} /></button>
		{:else}
			<h1 class:solo={messages.length === 0}>{folderLabel(data.folder)}</h1>
			<span class="spacer"></span>
			<span class="meta-text">{tt('common.messageCount', { count: messages.length })}</span>
			{#if data.folder === 'Trash' && messages.length > 0}
				<button class="btn btn-text btn-danger" type="button" onclick={emptyTrash} disabled={emptying}>
					<Icon name="delete_forever" />
					{emptying ? tt('folder.emptying') : tt('folder.emptyTrash')}
				</button>
			{/if}
		{/if}
	</div>

	{#if actionError}<div class="alert error mail-banner" role="alert">{actionError}</div>{/if}

	<StorageBanner locale={data.locale as Locale} />

	{#if messages.length === 0}
		<div class="empty">
			<div class="empty-icon" aria-hidden="true"><Icon name={data.folder === 'Starred' ? 'star' : 'mail'} size={32} /></div>
			<h2>{data.folder === 'Starred' ? tt('folder.emptyStarredTitle') : tt('folder.emptyTitle')}</h2>
			<p>{data.folder === 'Starred' ? tt('folder.emptyStarredBody') : tt('folder.emptyBody', { folder: folderLabel(data.folder) })}</p>
		</div>
	{:else}
		<ul class="message-list" aria-label={`${folderLabel(data.folder)} ${tt('inbox.title')}`}>
			{#each messages as message (message.id)}
				<MessageRow
					href={messageHref(message)}
					avatarName={addressLabel(message)}
					sender={`${message.direction === 'outbound' ? `${tt('compose.to')}: ` : ''}${addressLabel(message)}`}
					subject={message.subject}
					preview={message.preview || tt('inbox.noPreview')}
					time={formatDate(message.receivedAt)}
					unread={!message.flags.includes('\\Seen')}
					selected={selected.has(message.id)}
					onSelect={() => toggleSelected(message.id)}
					starred={message.flags.includes('\\Flagged')}
					attachmentLabel={message.hasAttachments ? tt('inbox.hasAttachments') : ''}
				/>
			{/each}
		</ul>
	{/if}

	<Pager page={data.pagination.page} totalPages={data.pagination.totalPages} baseHref={`/${data.folderSlug}`} nextCursor={data.pagination.nextCursor} prevCursor={data.pagination.prevCursor} />
</section>

<style>
	h1.solo {
		margin-left: var(--space-3);
	}
</style>
