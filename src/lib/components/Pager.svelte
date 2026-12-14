<script lang="ts">
	import Icon from './Icon.svelte';

	interface Props {
		page: number;
		totalPages: number;
		baseHref: string;
		/** Cursor of the last row on this page; Next uses it to skip OFFSET. */
		nextCursor?: string;
		/** Cursor of the first row on this page; Prev uses it to skip OFFSET. */
		prevCursor?: string;
	}
	let { page, totalPages, baseHref, nextCursor = '', prevCursor = '' }: Props = $props();

	// Page 1 is always the cheap no-offset query, so Prev to it needs no cursor.
	const prevHref = $derived(
		page <= 2
			? baseHref
			: prevCursor
				? `${baseHref}?page=${page - 1}&after=${encodeURIComponent(prevCursor)}`
				: `${baseHref}?page=${page - 1}`
	);
	const nextHref = $derived(
		nextCursor
			? `${baseHref}?page=${page + 1}&before=${encodeURIComponent(nextCursor)}`
			: `${baseHref}?page=${page + 1}`
	);

	const pages = $derived.by(() => {
		if (totalPages <= 7) {
			return Array.from({ length: totalPages }, (_, i) => i + 1);
		}
		// Windowing around the current page: first, last, current ±1, with ellipses.
		const items = new Set<number>([1, totalPages, page - 1, page, page + 1]);
		const sorted = [...items].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
		const out: (number | '…')[] = [];
		let prev = 0;
		for (const n of sorted) {
			if (n - prev > 1) out.push('…');
			out.push(n);
			prev = n;
		}
		return out;
	});

	function hrefFor(n: number): string {
		return n <= 1 ? baseHref : `${baseHref}?page=${n}`;
	}
</script>

{#if totalPages > 1}
	<nav class="pager" aria-label="Pagination">
		<a
			class="icon-btn pager-btn"
			class:disabled={page <= 1}
			aria-disabled={page <= 1}
			href={prevHref}
			aria-label="Previous page"
		><Icon name="chevron_left" /></a>
		<div class="pages">
			{#each pages as n (n === '…' ? `gap-${pages.indexOf(n)}` : n)}
				{#if n === '…'}
					<span class="gap">…</span>
				{:else}
					<a
						class="pager-link"
						class:active={n === page}
						aria-current={n === page ? 'page' : undefined}
						href={hrefFor(n)}
					>{n}</a>
				{/if}
			{/each}
		</div>
		<a
			class="icon-btn pager-btn"
			class:disabled={page >= totalPages}
			aria-disabled={page >= totalPages}
			href={page < totalPages ? nextHref : baseHref}
			aria-label="Next page"
		><Icon name="chevron_right" /></a>
	</nav>
{/if}

<style>
	.pager {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		padding: var(--space-4) 0;
	}
	.pages {
		display: flex;
		align-items: center;
		gap: 2px;
	}
	.pager-link {
		display: inline-grid;
		place-items: center;
		min-width: 40px;
		height: 40px;
		padding: 0 var(--space-2);
		border-radius: var(--radius-full);
		color: var(--md-on-surface-variant);
		font-weight: 500;
	}
	.pager-link:hover {
		background: var(--md-hover);
	}
	.pager-link.active {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.pager-btn.disabled {
		opacity: 0.38;
		pointer-events: none;
	}
	.gap {
		padding: 0 var(--space-1);
		color: var(--md-outline);
	}
	@media (max-width: 480px) {
		.pager .gap {
			display: none;
		}
	}
</style>
