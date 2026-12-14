<script lang="ts">
import { enhance } from '$app/forms';
import { beforeNavigate } from '$app/navigation';
import { onMount, untrack } from 'svelte';
import { toastStore } from '$lib/toast';
import { t, type Locale } from '$lib/i18n';
import Icon from '$lib/components/Icon.svelte';
let { data, form } = $props();
const tt = (key: string, params?: Record<string, string | number>) =>
	t(data.locale as Locale, key, params);
let fileInput: HTMLInputElement;
let files = $state<File[]>([]);
let sending = $state(false);
let dragActive = $state(false);
let dirty = $state(false);

let storage = $state<{ used_bytes: number; quota_bytes: number; message_count: number; quota_messages: number } | null>(null);

const totalSize = $derived(files.reduce((total, file) => total + file.size, 0));

const projectedUsage = $derived.by(() => {
		if (!storage) return null;
		const projectedBytes = Number(storage.used_bytes || 0) + totalSize;
		const projectedMessages = Number(storage.message_count || 0) + 1;
		const qBytes = Number(storage.quota_bytes || 0);
		const qMessages = Number(storage.quota_messages || 0);
		const overBytes = qBytes > 0 && projectedBytes > qBytes;
		const overMessages = qMessages > 0 && projectedMessages > qMessages;
		return { projectedBytes, projectedMessages, overBytes, overMessages };
	});

onMount(async () => {
		try {
			const response = await fetch('/api/storage', { headers: { accept: 'application/json' } });
			if (response.ok) storage = await response.json();
		} catch {
			/* silent — compose must remain functional even if storage is briefly unavailable */
		}
	});

	/* ---- Manual draft save ---- */
	// Capture the SSR prefill once (intentionally not reactive).
	const initPrefill = untrack(() => data.prefill);
	const initDraftId = untrack(() => data.draftId || '');
	const initTo = initPrefill.to;
	const initCc = initPrefill.cc || '';
	const initSubject = initPrefill.subject;
	const initText = initPrefill.text || '';
	const initSnapshot = JSON.stringify({ to: initTo.trim(), cc: initCc.trim(), subject: initSubject.trim(), text: initText });
	let to = $state(initTo);
	let cc = $state(initCc);
	let subject = $state(initSubject);
	let text = $state(initText);
	let draftId = $state(initDraftId);
	let draftStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let sent = $state(false);

	const draftSnapshot = $derived(
		JSON.stringify({ to: to.trim(), cc: cc.trim(), subject: subject.trim(), text })
	);
	const hasContent = $derived(to.trim() !== '' || subject.trim() !== '' || text.trim() !== '');
	let savedSnapshot = $state('');

	// Mark the composer dirty once the user edits anything (used by the exit
	// confirmation); a successful save or send clears it. Also clear the
	// transient "saved" indicator as soon as the user types again.
	$effect(() => {
		if (draftSnapshot !== initSnapshot) dirty = true;
		if (draftStatus === 'saved' && draftSnapshot !== savedSnapshot) draftStatus = 'idle';
	});

	async function saveDraft() {
		if (sent || !hasContent || draftStatus === 'saving') return;
		draftStatus = 'saving';
		try {
			const resp = await fetch('/api/messages/draft', {
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ id: draftId || undefined, to, cc, subject, text })
			});
			if (resp.ok) {
				const result = (await resp.json()) as { id: string };
				draftId = result.id;
				savedSnapshot = draftSnapshot;
				draftStatus = 'saved';
				dirty = false;
			} else {
				draftStatus = 'error';
			}
		} catch {
			draftStatus = 'error';
		}
	}

function chooseFiles(selected: FileList | null) {
		if (!selected) return;
		const next = [...files];
		for (const file of Array.from(selected)) {
			if (next.length >= 20) break;
			if (!next.some((item) => item.name === file.name && item.size === file.size)) next.push(file);
		}
		files = next;
		syncInput();
	}

function removeFile(index: number) {
		files = files.filter((_, itemIndex) => itemIndex !== index);
		syncInput();
	}

function syncInput() {
		if (!fileInput) return;
		const transfer = new DataTransfer();
		for (const file of files) transfer.items.add(file);
		fileInput.files = transfer.files;
	}

function formatSize(bytes: number) {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
		return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	}
function formatMB(bytes: number) {
		return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
	}
</script>

<svelte:head><title>{tt('compose.title')} · {tt('common.brandName')}</title></svelte:head>

<section class="mail-page compose-page">
	<div class="list-toolbar">
		<a class="back icon-btn" href="/inbox" aria-label={tt('message.backToInbox')}>
			<Icon name="arrow_back" size={22} />
		</a>
		<h1>{draftId ? tt('compose.updateDraft') : tt('compose.title')}</h1>
	</div>

	<div class="page-body">
		{#if projectedUsage && (projectedUsage.overBytes || projectedUsage.overMessages)}
			<div class="alert warn quota-warn" role="alert">
				<Icon name="warning" />
				<div>
					<strong>{tt('compose.storageWarning.bytes')}</strong>
					<span>
						{#if projectedUsage.overBytes}Storage: {formatMB(projectedUsage.projectedBytes)} of {storage?.quota_bytes ? formatMB(storage.quota_bytes) : '∞'}. {/if}
						{#if projectedUsage.overMessages}Messages: {projectedUsage.projectedMessages.toLocaleString()} of {storage?.quota_messages ? storage.quota_messages.toLocaleString() : '∞'}.{/if}
						Send will fail unless you free space first.
					</span>
				</div>
			</div>
		{/if}

		<form method="POST" action="?/send" enctype="multipart/form-data" class="composer" use:enhance={() => {
					sending = true;
					return async ({ update, result }) => {
						await update();
						sending = false;
						if (result.type === 'success' || result.type === 'redirect') {
							// Message is on its way — stop autosaving and let the server-side
							// action delete the draft.
							sent = true;
							toastStore.success(tt('toast.send.success'));
							dirty = false;
						} else if (result.type === 'failure') {
							const data = result.data as { error?: string } | null;
							if (data?.error) toastStore.error(data.error);
						}
					};
		}}>
			<div class="address-fields">
				<label class="field inline"><span>{tt('compose.from')}</span><input type="text" value={data.user.email} disabled /></label>
				<label class="field inline"><span>{tt('compose.to')}</span><input type="text" name="to" bind:value={to} placeholder={tt('compose.toPlaceholder')} required autocomplete="off" /></label>
				<label class="field inline subject"><span>{tt('compose.subject')}</span><input type="text" name="subject" bind:value={subject} placeholder={tt('compose.subjectPlaceholder')} required /></label>
			</div>

			<label class="message-field">
				<span class="sr-only">{tt('compose.body')}</span>
				<textarea name="body" bind:value={text} rows="15" placeholder={tt('compose.bodyPlaceholder')} required></textarea>
			</label>

			<input type="hidden" name="draft_id" value={draftId} />

			<input bind:this={fileInput} class="file-input" type="file" name="attachments" multiple onchange={(event) => chooseFiles(event.currentTarget.files)} />
			<div
				class="drop-zone"
				class:active={dragActive}
				role="button"
				tabindex="0"
				onclick={() => fileInput.click()}
				onkeydown={(event) => { if (event.key === 'Enter' || event.key === ' ') fileInput.click(); }}
				ondragover={(event) => { event.preventDefault(); dragActive = true; }}
				ondragleave={() => (dragActive = false)}
				ondrop={(event) => { event.preventDefault(); dragActive = false; if (event.dataTransfer) chooseFiles(event.dataTransfer.files); }}
			>
				<Icon name="attach_file" />
				<span>{tt('compose.attachmentsAdd')}</span><small>{tt('compose.maxAttachments')}</small>
			</div>

			{#if files.length}
				<ul class="attachments" aria-label={tt('compose.attachmentsAria')}>
					{#each files as file, index (`${file.name}-${file.size}`)}
						<li>
							<div class="file-icon"><Icon name="description" size={24} /></div>
							<div><strong>{file.name}</strong><span>{formatSize(file.size)}</span></div>
							<button type="button" class="icon-btn" onclick={() => removeFile(index)} aria-label={`${tt('compose.attachmentsRemove')}: ${file.name}`} title={tt('compose.attachmentsRemove')}><Icon name="close" /></button>
						</li>
					{/each}
				</ul>
			{/if}

			{#if form?.error}<div class="alert error" role="alert">{form.error}</div>{/if}

			<footer class="composer-footer">
				<div class="footer-left">
					<span class="draft-status" aria-live="polite">
						{#if draftStatus === 'saving'}<span class="saving">{tt('compose.draftStatus.saving')}</span>
						{:else if draftStatus === 'saved'}<span class="saved"><Icon name="check" size={16} />{tt('compose.draftStatus.saved')}</span>
						{:else if draftStatus === 'error'}<span class="status-error">{tt('compose.draftStatus.error')}</span>{/if}
					</span>
					<span class="file-info" class:over-limit={totalSize > 26_214_400}>{files.length ? `${tt('common.messageCount', { count: files.length })} · ${formatSize(totalSize)}` : tt('compose.noAttachments')}</span>
					{#if data.sendQuota.quota > 0}
						<span class="send-quota" class:quota-exhausted={data.sendQuota.used >= data.sendQuota.quota}>
							{tt('compose.sendQuota', { used: data.sendQuota.used, quota: data.sendQuota.quota })}
						</span>
					{/if}
				</div>
				<div class="footer-actions">
					<button type="button" class="btn btn-text save-draft" onclick={saveDraft} disabled={sent || !hasContent || draftStatus === 'saving'} title={tt('compose.saveDraft')}>
						<Icon name="save" />
						{draftId ? tt('compose.updateDraft') : tt('compose.saveDraft')}
					</button>
					<button class="btn btn-primary send" type="submit" disabled={sending || totalSize > 26_214_400}>
						<Icon name="send" />
						{sending ? tt('compose.sending') : tt('compose.send')}
					</button>
				</div>
			</footer>
		</form>
	</div>
</section>

<style>
	.address-fields {
		display: flex;
		flex-direction: column;
	}
	.field.inline {
		flex-direction: row;
		align-items: center;
		gap: var(--space-3);
		margin: 0;
		border-bottom: 1px solid var(--md-outline-variant);
	}
	.field.inline:focus-within {
		border-bottom-color: var(--md-primary);
	}
	/* Undo the notched-label treatment: these are inline rows. */
	.field.inline > span:first-child {
		position: static;
		flex: none;
		width: 72px;
		padding: 0;
		background: none;
		font-size: 14px;
	}
	.field.inline > input:not([type='checkbox']):not([type='radio']) {
		flex: 1;
		min-width: 0;
		min-height: 48px;
		padding: 0;
		border: 0;
		box-shadow: none;
		font-size: 16px;
	}
	.field.inline input:disabled {
		color: var(--md-on-surface-variant);
	}
	.message-field {
		display: block;
		padding: var(--space-4) 0;
	}
	.message-field textarea {
		width: 100%;
		min-height: 320px;
		padding: 0;
		border: 0;
		box-shadow: none;
		font-size: 16px;
		line-height: 1.6;
		resize: vertical;
	}
	.message-field textarea:focus {
		box-shadow: none;
	}
	.file-input {
		display: none;
	}
	.drop-zone {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-bottom: var(--space-3);
		padding: var(--space-3) var(--space-4);
		border: 1px dashed var(--md-outline);
		border-radius: var(--radius-md);
		color: var(--md-on-surface-variant);
		cursor: pointer;
	}
	.drop-zone:hover,
	.drop-zone.active {
		border-color: var(--md-primary);
		background: var(--accent-subtle);
		color: var(--md-primary);
	}
	.drop-zone small {
		margin-left: auto;
		font-size: 12px;
	}
	.attachments {
		display: grid;
		gap: var(--space-2);
		margin: 0 0 var(--space-3);
		padding: 0;
		list-style: none;
	}
	.attachments li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--md-surface-container);
	}
	.file-icon {
		display: flex;
		color: var(--md-primary);
	}
	.attachments li > div:nth-child(2) {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.attachments strong {
		overflow: hidden;
		font-weight: 500;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.attachments span {
		color: var(--md-on-surface-variant);
		font-size: 12px;
	}
	.alert {
		margin-bottom: var(--space-3);
	}
	.quota-warn div {
		display: grid;
	}
	.composer-footer {
		display: flex;
		flex-wrap: wrap-reverse;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		position: sticky;
		bottom: 0;
		z-index: 2;
		padding: var(--space-3) 0;
		background: var(--md-panel);
		border-top: 1px solid var(--md-outline-variant);
	}
	.footer-left {
		display: flex;
		flex-wrap: wrap;
		column-gap: var(--space-3);
		color: var(--md-on-surface-variant);
		font-size: 12px;
	}
	.draft-status {
		display: inline-flex;
		align-items: center;
	}
	.draft-status:empty {
		display: none;
	}
	.saved {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--color-success);
	}
	.status-error,
	.over-limit,
	.quota-exhausted {
		color: var(--md-error);
	}
	.footer-actions {
		display: flex;
		gap: var(--space-2);
		margin-left: auto;
	}
	@media (max-width: 760px) {
		.field.inline > span:first-child {
			width: 56px;
		}
		.message-field textarea {
			min-height: 200px;
			resize: none;
		}
		.composer-footer {
			padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom, 0px));
		}
		.drop-zone small {
			display: none;
		}
	}

	/* The message box takes whatever height the panel has left. */
	.compose-page,
	.page-body,
	.composer,
	.message-field {
		display: flex;
		flex-direction: column;
	}
	.compose-page {
		min-height: 100%;
		padding-bottom: 0;
	}
	.page-body,
	.composer,
	.message-field {
		flex: 1 0 auto;
	}
	/* A basis, not `auto`, so the `rows` height doesn't push the footer off. */
	.message-field textarea {
		flex: 1 0 200px;
	}
	.page-body {
		padding-top: var(--space-2);
		padding-bottom: 0;
	}
	/* The panel only has a min-height here, so size against the viewport. */
	@media (max-width: 760px) {
		.compose-page {
			min-height: calc(100dvh - var(--header-height) - env(safe-area-inset-top, 0px));
		}
	}
</style>
