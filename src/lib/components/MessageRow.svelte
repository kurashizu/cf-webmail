<script lang="ts">
	import type { Snippet } from 'svelte';
	import { initials } from '$lib/format';
	import Icon from './Icon.svelte';

	interface Props {
		href: string;
		/** Name used for the avatar; `sender` may carry a "To:" prefix. */
		avatarName: string;
		sender: string;
		subject: string;
		preview: string;
		time: string;
		unread: boolean;
		selected?: boolean;
		/** Omit to render a row without a checkbox. */
		onSelect?: () => void;
		starred?: boolean;
		attachmentLabel?: string;
		tag?: string;
		linkLabel?: string;
		actions?: Snippet;
	}
	let {
		href,
		avatarName,
		sender,
		subject,
		preview,
		time,
		unread,
		selected = false,
		onSelect,
		starred = false,
		attachmentLabel = '',
		tag = '',
		linkLabel,
		actions
	}: Props = $props();
</script>

<li class="msg" class:unread class:selected class:selectable={!!onSelect}>
	{#if onSelect}
		<label class="row-select" aria-label={`Select ${subject}`}>
			<input type="checkbox" checked={selected} onchange={onSelect} />
		</label>
	{/if}
	<a {href} class="message-link" aria-label={linkLabel}>
		<div class="avatar" aria-hidden="true">{initials(avatarName)}</div>
		<div class="meta">
			<div class="line">
				<span class="from">{sender}</span>
				<span class="time">{time}</span>
			</div>
			<div class="line">
				<span class="subject">{subject}</span>
				{#if tag}<span class="badge">{tag}</span>{/if}
				{#if attachmentLabel}<span class="mark" title={attachmentLabel}><Icon name="attach_file" size={16} /></span>{/if}
				{#if starred}<span class="mark star"><Icon name="star_fill" size={16} /></span>{/if}
			</div>
			<div class="preview">{preview}</div>
		</div>
	</a>
	{#if actions}<div class="row-actions">{@render actions()}</div>{/if}
</li>

<style>
	.msg {
		display: flex;
		align-items: stretch;
		border-bottom: 1px solid var(--md-outline-variant);
		transition: background-color var(--transition-fast);
	}
	.msg:hover {
		background: var(--md-surface-container-low);
	}
	.msg.selected {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.row-select {
		display: grid;
		place-items: center;
		flex: none;
		width: 48px;
		padding-left: var(--space-3);
		cursor: pointer;
		box-sizing: content-box;
	}
	.message-link {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--space-4);
		min-width: 0;
		padding: var(--space-3) var(--space-3);
	}
	.msg:not(.selectable) .message-link {
		padding-inline: var(--space-5);
	}
	.message-link:focus-visible {
		outline-offset: -2px;
	}
	.meta {
		flex: 1;
		min-width: 0;
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.from,
	.subject,
	.preview {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.from {
		flex: 1;
		min-width: 0;
		font-size: 16px;
		line-height: 22px;
	}
	.subject {
		flex: 1;
		min-width: 0;
		line-height: 20px;
	}
	.preview,
	.time {
		color: var(--md-on-surface-variant);
	}
	.preview {
		font-size: 13px;
	}
	.time {
		flex: none;
		font-size: 12px;
	}
	.unread .from,
	.unread .subject,
	.unread .time {
		color: var(--md-on-surface);
		font-weight: 700;
	}
	.unread .time {
		color: var(--md-primary);
	}
	.mark {
		display: inline-flex;
		color: var(--md-on-surface-variant);
	}
	.mark.star {
		color: var(--color-star);
	}
	.row-actions {
		display: flex;
		align-items: center;
		flex: none;
		padding-right: var(--space-2);
	}

	@media (max-width: 760px) {
		.row-select {
			width: 40px;
			padding-left: var(--space-1);
		}
		.message-link {
			gap: var(--space-3);
			padding-inline: var(--space-1);
		}
		.msg:not(.selectable) .message-link {
			padding-inline: var(--space-4);
		}
		/* Phones keep only the star; read/trash live in the selection toolbar. */
		.row-actions :global(.secondary) {
			display: none;
		}
		.row-actions {
			align-items: flex-end;
			padding: 0 var(--space-1) var(--space-2) 0;
		}
	}
</style>
