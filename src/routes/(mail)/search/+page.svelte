<script lang="ts">
	import { formatDate } from '$lib/format';
	import Icon from '$lib/components/Icon.svelte';
	import MessageRow from '$lib/components/MessageRow.svelte';
	import { t, type Locale } from '$lib/i18n';
	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);
	let filtersOpen = $state(false);
	let initialised = false;
	$effect(() => {
		if (!initialised) {
			filtersOpen = data.hasFilters;
			initialised = true;
		}
	});
	const activeFilterCount = $derived([
		data.filters.folder !== 'all',
		data.filters.status !== 'any',
		data.filters.starred,
		data.filters.hasAttachments,
		!!data.filters.from,
		!!data.filters.to
	].filter(Boolean).length);

	function addressLabel(message: any) {
		if (message.direction !== 'outbound') return message.fromName || message.fromAddr || tt('inbox.unknownSender');
		const recipients = message.to || [];
		if (!recipients.length) return tt('inbox.noRecipients');
		const first = recipients[0];
		const label = first.name || first.addr || tt('inbox.unknownRecipient');
		return recipients.length > 1 ? `${label} +${recipients.length - 1}` : label;
	}

	function folderSlug(folder: string) {
		return folder === 'INBOX' ? 'inbox' : folder.toLowerCase();
	}
</script>

<svelte:head><title>{data.query ? `${tt('search.title')}: ${data.query}` : tt('search.title')} · {tt('common.brandName')}</title></svelte:head>

<section class="mail-page">
	<form class="page-search" action="/search" method="GET">
		<div class="search-row">
			<div class="query-field">
				<Icon name="search" />
				<input name="q" value={data.query} maxlength="100" placeholder={tt('search.placeholder')} aria-label={tt('search.aria')} />
			</div>
			<button class="icon-btn" class:active={activeFilterCount > 0 || filtersOpen} type="button" onclick={() => (filtersOpen = !filtersOpen)} aria-expanded={filtersOpen} aria-label={tt('search.filtersButton')} title={tt('search.filtersButton')}>
				<Icon name="tune" />
				{#if activeFilterCount}<span class="filter-count">{activeFilterCount}</span>{/if}
			</button>
			<button class="btn btn-primary" type="submit">{tt('search.title')}</button>
		</div>
		{#if filtersOpen}
			<div class="filters">
				<label class="field"><span>{tt('search.folderLabel')}</span><select name="folder" value={data.filters.folder}><option value="all">{tt('search.folderAll')}</option><option value="inbox">{tt('search.folderInbox')}</option><option value="sent">{tt('search.folderSent')}</option><option value="drafts">{tt('search.folderDrafts')}</option><option value="trash">{tt('search.folderTrash')}</option></select></label>
				<label class="field"><span>{tt('search.statusLabel')}</span><select name="status" value={data.filters.status}><option value="any">{tt('search.statusAny')}</option><option value="unread">{tt('search.statusUnread')}</option><option value="read">{tt('search.statusRead')}</option></select></label>
				<label class="field"><span>{tt('search.fromDate')}</span><input type="date" name="from" value={data.filters.from} /></label>
				<label class="field"><span>{tt('search.toDate')}</span><input type="date" name="to" value={data.filters.to} /></label>
				<div class="checks">
					<label><input type="checkbox" name="starred" value="1" checked={data.filters.starred} /><span>{tt('search.starredOnly')}</span></label>
					<label><input type="checkbox" name="attachments" value="1" checked={data.filters.hasAttachments} /><span>{tt('search.hasAttachments')}</span></label>
					{#if activeFilterCount}<a class="btn btn-text reset" href={data.query ? `/search?q=${encodeURIComponent(data.query)}` : '/search'}>{tt('search.resetFilters')}</a>{/if}
				</div>
			</div>
		{/if}
		{#if data.query || data.hasFilters}<p class="summary">{tt('search.resultsCount', { count: data.messages.length })}{data.query ? tt('search.resultsForQuery', { query: data.query }) : tt('search.resultsForFilters')}</p>{/if}
	</form>

	{#if !data.query && !data.hasFilters}
		<div class="empty">
			<div class="empty-icon" aria-hidden="true"><Icon name="search" size={32} /></div>
			<h2>{tt('search.emptyTitle')}</h2>
			<p>{tt('search.emptyBody')}</p>
		</div>
	{:else if data.messages.length === 0}
		<div class="empty">
			<div class="empty-icon" aria-hidden="true"><Icon name="close" size={32} /></div>
			<h2>{tt('search.emptyFilteredTitle')}</h2>
			<p>{tt('search.emptyFilteredBody')}</p>
		</div>
	{:else}
		<ul class="message-list" aria-label={tt('search.resultsAria')}>
			{#each data.messages as message (message.id)}
				<MessageRow
					href={`/${folderSlug(message.folder)}/${message.id}`}
					avatarName={addressLabel(message)}
					sender={`${message.direction === 'outbound' ? `${tt('compose.to')}: ` : ''}${addressLabel(message)}`}
					subject={message.subject}
					preview={message.preview || tt('inbox.noPreview')}
					time={formatDate(message.receivedAt)}
					unread={!message.flags.includes('\\Seen')}
					starred={message.flags.includes('\\Flagged')}
					attachmentLabel={message.hasAttachments ? tt('inbox.hasAttachment') : ''}
					tag={message.folder === 'INBOX' ? tt('nav.inbox') : message.folder}
				/>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.page-search {
		padding: var(--space-2) var(--space-6);
		border-bottom: 1px solid var(--md-outline-variant);
	}
	.search-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.query-field {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
		height: 40px;
		padding: 0 var(--space-4);
		border-radius: var(--radius-full);
		background: var(--md-surface-container-high);
		color: var(--md-on-surface-variant);
	}
	.query-field:focus-within {
		outline: 2px solid var(--md-primary);
	}
	.query-field input:not([type='checkbox']):not([type='radio']) {
		flex: 1;
		min-width: 0;
		padding: 0;
		border: 0;
		box-shadow: none;
		font-size: 16px;
	}
	.search-row .icon-btn {
		position: relative;
	}
	.icon-btn.active {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.filter-count {
		position: absolute;
		top: 2px;
		right: 2px;
		min-width: 16px;
		height: 16px;
		border-radius: var(--radius-full);
		background: var(--md-primary);
		color: var(--md-on-primary);
		font-size: 11px;
		line-height: 16px;
	}
	.filters {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--space-3);
		padding-top: var(--space-3);
	}
	.checks {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		grid-column: 1 / -1;
		gap: var(--space-5);
		min-height: 40px;
	}
	.checks label {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
	}
	.reset {
		margin-left: auto;
	}
	.summary {
		margin: var(--space-3) 0 0;
		color: var(--md-on-surface-variant);
		font-size: 12px;
	}
	@media (max-width: 900px) {
		.filters {
			grid-template-columns: 1fr 1fr;
		}
	}
	@media (max-width: 480px) {
		.search-row .btn {
			padding: 0 var(--space-4);
		}
	}
	@media (max-width: 760px) {
		.page-search {
			padding: var(--space-2) var(--space-4);
		}
	}
</style>
