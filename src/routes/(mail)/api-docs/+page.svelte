<script lang="ts">
	import Icon from '$lib/components/Icon.svelte';
	import { onMount } from 'svelte';
	import { t, type Locale } from '$lib/i18n';

	let { data } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	let activeSectionId = $state('');
	let copyState = $state<'idle' | 'copied' | 'error'>('idle');
	let copyTimer: ReturnType<typeof setTimeout> | null = null;

	$effect.pre(() => {
		if (!activeSectionId && data.sections.length) {
			activeSectionId = data.sections[0].id;
		}
	});

	const activeSection = $derived(
		data.sections.find((section) => section.id === activeSectionId) ?? data.sections[0]
	);
	const activeIndex = $derived(
		Math.max(
			0,
			data.sections.findIndex((section) => section.id === activeSectionId)
		)
	);

	const exampleRequest = $derived(
		[
			`# 1. Log in through the form action to obtain a Session cookie.`,
			`curl -c /tmp/cj -X POST ${data.baseUrl}/login \\`,
			`  -H "Origin: ${data.baseUrl}" \\`,
			`  -H "Referer: ${data.baseUrl}/login" \\`,
			`  --data-urlencode "email=you@${data.domain}" \\`,
			`  --data-urlencode "password=yourpassword"`,
			``,
			`# 2. Use the cookie jar on any endpoint below.`,
			`curl -b /tmp/cj ${data.baseUrl}${data.jsonPath}`
		].join('\n')
	);

	function selectSection(id: string) {
		activeSectionId = id;
		if (typeof window !== 'undefined') {
			history.replaceState(null, '', `#${id}`);
		}
	}

	async function copyJsonUrl() {
		if (copyTimer) {
			clearTimeout(copyTimer);
			copyTimer = null;
		}
		const url = `${data.baseUrl}${data.jsonPath}`;
		try {
			await navigator.clipboard.writeText(url);
			copyState = 'copied';
		} catch {
			copyState = 'error';
		}
		copyTimer = setTimeout(() => (copyState = 'idle'), 1800);
	}

	function methodClass(method: string) {
		const verb = method.split('/')[0].trim();
		if (verb === 'GET') return 'verb get';
		if (verb === 'POST') return 'verb post';
		if (verb === 'DELETE') return 'verb delete';
		if (verb === 'PUT' || verb === 'PATCH') return 'verb put';
		return 'verb other';
	}

	function authLabel(level: 'session' | 'admin' | 'public') {
		if (level === 'public') return tt('apiDocs.authPublic');
		if (level === 'admin') return tt('apiDocs.authAdmin');
		return tt('apiDocs.authSession');
	}

	onMount(() => {
		if (typeof window === 'undefined') return;
		const initial = window.location.hash.replace(/^#/, '');
		if (initial && data.sections.some((section) => section.id === initial)) {
			activeSectionId = initial;
		}
	});
</script>

<svelte:head>
	<title>{data.meta.title} · {tt('apiDocs.title')}</title>
	<meta name="description" content={data.meta.tagline} />
</svelte:head>

<section class="mail-page">
	<header class="list-toolbar">
		<h1>{data.meta.title}</h1>
	</header>

	<div class="page-body">
		<p class="page-intro">{data.meta.tagline}</p>

		<div class="intro card">
			<div class="intro-icon" aria-hidden="true">
				<Icon name="api" size={24} />
			</div>
			<div class="intro-body">
				<div class="intro-top">
					<div>
						<h2>Base URL & authentication</h2>
						<p>
							All endpoints live at <code>{data.baseUrl}/api/…</code>. Authenticate with the
							<code>session</code> cookie minted by <code>/login</code> — there is no API-key login.
						</p>
					</div>
					<div class="intro-actions">
						<a class="badge-link" href={data.jsonPath} target="_blank" rel="noopener">
							<Icon name="open_in_new" size={16} />
							<span>JSON</span>
						</a>
						<button
							type="button"
							class="copy-btn"
							class:copied={copyState === 'copied'}
							class:errored={copyState === 'error'}
							onclick={copyJsonUrl}
							aria-label={tt('apiDocs.copyUrl')}
						>
							{#if copyState === 'copied'}
								<Icon name="check" size={16} />
								{tt('apiDocs.copied')}
							{:else if copyState === 'error'}
								<Icon name="error" size={16} />
								Press ⌘/Ctrl+C
							{:else}
								<Icon name="content_copy" size={16} />
								{tt('apiDocs.copyUrl')}
							{/if}
						</button>
					</div>
				</div>
				<details class="snippet">
					<summary>
						<Icon name="keyboard_arrow_down" />
						Show a working curl example
					</summary>
					<pre class="code-block"><code>{exampleRequest}</code></pre>
				</details>
			</div>
		</div>

		<div class="tabs" role="tablist" aria-label="API sections">
			{#each data.sections as section, index (section.id)}
				<button
					type="button"
					role="tab"
					id={`tab-${section.id}`}
					aria-selected={activeSectionId === section.id}
					aria-controls={`panel-${section.id}`}
					tabindex={activeSectionId === section.id ? 0 : -1}
					class="tab"
					class:active={activeSectionId === section.id}
					onclick={() => selectSection(section.id)}
				>
					<span class="tab-title">{section.title}</span>
					<span class="tab-count">{section.endpoints.length}</span>
				</button>
			{/each}
		</div>

		{#if activeSection}
				<div
					id={`panel-${activeSection.id}`}
					role="tabpanel"
					aria-labelledby={`tab-${activeSection.id}`}
					class="panel"
				>
				<header class="panel-head">
					<p class="panel-tag">Section {activeIndex + 1} of {data.sections.length}</p>
					<h2>{activeSection.title}</h2>
					<p class="panel-tagline">{activeSection.tagline}</p>
				</header>
				<div class="endpoints">
					{#each activeSection.endpoints as endpoint (endpoint.id)}
						<article class="endpoint">
							<header class="endpoint-head">
								<h3>
									<span class={methodClass(endpoint.method)}>{endpoint.method}</span>
									<code class="path">{endpoint.path}</code>
								</h3>
								<span class="auth-tag" data-level={endpoint.auth}>{authLabel(endpoint.auth)}</span>
							</header>
							<p class="summary">{endpoint.summary}</p>
							<p class="description">{endpoint.description}</p>

							{#if endpoint.requestFields?.length}
								<h4>Request</h4>
								<div class="fields">
									<div class="fields-head">
										<span>Field</span>
										<span>Type</span>
										<span>Notes</span>
									</div>
									{#each endpoint.requestFields as field (field.name)}
										<div class="field-row">
											<div class="field-name">
												<code>{field.name}</code>
												{#if field.required}<span class="req">required</span>{/if}
											</div>
											<div class="field-type">
												{#if field.values && field.values.length}
													<span class="enum">{field.type}</span>
													<ul class="enum-values">
														{#each field.values as v (v)}<li>{v}</li>{/each}
													</ul>
												{:else}
													{field.type}
												{/if}
											</div>
											<div class="field-desc">{field.description}</div>
										</div>
									{/each}
								</div>
							{/if}

							{#if endpoint.responseExample}
								<h4>Response</h4>
								<pre class="code-block"><code>{endpoint.responseExample}</code></pre>
							{/if}

							{#if endpoint.notes}
								<p class="notes">{endpoint.notes}</p>
							{/if}
						</article>
					{/each}
				</div>
				<nav class="panel-nav" aria-label="Section navigation">
					<button
						type="button"
						class="pager"
						disabled={activeIndex === 0}
						onclick={() => selectSection(data.sections[activeIndex - 1].id)}
					>
						<Icon name="chevron_left" />
						<span>
							<small>Previous</small>
							<strong>{activeIndex > 0 ? data.sections[activeIndex - 1].title : '—'}</strong>
						</span>
					</button>
					<button
						type="button"
						class="pager next"
						disabled={activeIndex === data.sections.length - 1}
						onclick={() => selectSection(data.sections[activeIndex + 1].id)}
					>
						<span>
							<small>Next</small>
							<strong>{activeIndex < data.sections.length - 1 ? data.sections[activeIndex + 1].title : '—'}</strong>
						</span>
						<Icon name="chevron_right" />
					</button>
				</nav>
						</div>
					{/if}
	</div>
</section>

<style>
	.subtitle {
		max-width: 640px;
		margin: 6px 0 0;
		color: var(--text-muted);
		font-size: 13px;
		line-height: 1.6;
	}

	.intro {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr);
		gap: var(--space-4);
		padding: var(--space-5);
		margin-bottom: var(--space-5);
	}
	.intro-icon {
		width: 44px;
		height: 44px;
		display: grid;
		place-items: center;
		border-radius: var(--radius-lg);
		background: var(--accent-subtle);
		color: var(--accent);
	}
	.intro-icon :global(svg) {
		width: 22px;
		height: 22px;
	}
	.intro-top {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-4);
	}
	.intro h2 {
		margin: 0;
		font-size: 15px;
		font-weight: 600;
	}
	.intro p {
		margin: 5px 0 0;
		color: var(--text-secondary);
		font-size: 13px;
		line-height: 1.6;
	}
	.intro code {
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--bg-elevated);
		color: var(--accent);
		font-size: 12px;
	}
	.intro-actions {
		display: inline-flex;
		flex: none;
		gap: 7px;
	}
	.badge-link,
	.copy-btn {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 7px 11px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-card);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
		transition:
			border-color var(--transition-fast),
			background var(--transition-fast),
			color var(--transition-fast);
	}
	.badge-link:hover,
	.copy-btn:hover {
		border-color: var(--border-hover);
		color: var(--text-primary);
	}
	.badge-link :global(svg),
	.copy-btn :global(svg) {
		width: 13px;
		height: 13px;
	}
	.copy-btn.copied {
		border-color: var(--color-success-border);
		color: var(--color-success);
	}
	.copy-btn.errored {
		border-color: var(--color-danger-border);
		color: var(--color-danger);
	}

	.snippet {
		margin-top: var(--space-4);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-secondary);
		overflow: hidden;
	}
	.snippet summary {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 9px 13px;
		cursor: pointer;
		list-style: none;
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 500;
	}
	.snippet summary::-webkit-details-marker {
		display: none;
	}
	.snippet summary :global(svg) {
		width: 13px;
		height: 13px;
		transition: transform var(--transition-fast);
	}
	.snippet[open] summary :global(svg) {
		transform: rotate(180deg);
	}
	.snippet summary:hover {
		color: var(--accent);
	}
	.code-block {
		margin: 0;
		padding: 13px 15px;
		border-top: 1px solid var(--border);
		background: var(--bg-primary);
		color: var(--text-secondary);
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.65;
		overflow-x: auto;
		white-space: pre;
	}
	.code-block code {
		background: transparent;
		padding: 0;
		color: inherit;
	}

	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		padding: 4px;
		margin-bottom: var(--space-5);
		border: 1px solid var(--border);
		border-radius: var(--radius-lg);
		background: var(--bg-card);
	}
	.tab {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 9px 13px;
		border-radius: var(--radius-md);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 500;
		white-space: nowrap;
		transition: all var(--transition-fast);
	}
	.tab:hover {
		background: var(--bg-elevated);
		color: var(--text-primary);
	}
	.tab.active {
		background: var(--accent);
		color: white;
		box-shadow: var(--shadow-glow);
	}
	.tab-count {
		min-width: 18px;
		padding: 1px 6px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-secondary) 14%, transparent);
		color: inherit;
		font-size: 12px;
		font-weight: 700;
		text-align: center;
	}
	.tab.active .tab-count {
		background: color-mix(in srgb, var(--bg-primary) 30%, transparent);
	}

	.panel {
		display: grid;
		gap: var(--space-4);
	}
	.panel-head {
		padding-bottom: var(--space-4);
		border-bottom: 1px solid var(--border);
	}
	.panel-tag {
		margin: 0;
		color: var(--accent);
		font-size: 12px;
		font-weight: 700;
	}
	.panel-head h2 {
		margin: 4px 0 0;
		font-size: 20px;
		font-weight: 600;
	}
	.panel-tagline {
		margin: 4px 0 0;
		color: var(--text-muted);
		font-size: 13px;
	}

	.endpoints {
		display: grid;
		gap: var(--space-4);
	}
	.endpoint {
		padding: var(--space-4);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-card);
	}
	.endpoint-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: var(--space-3);
		margin-bottom: 8px;
	}
	.endpoint-head h3 {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		margin: 0;
		font-size: 14px;
		font-weight: 600;
	}
	.verb {
		display: inline-block;
		padding: 3px 8px;
		border-radius: var(--radius-md);
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 700;
	}
	.verb.get {
		background: var(--color-success-bg);
		color: var(--color-success);
	}
	.verb.post {
		background: var(--accent-subtle);
		color: var(--accent);
	}
	.verb.delete {
		background: var(--color-danger-bg);
		color: var(--color-danger);
	}
	.verb.put {
		background: color-mix(in srgb, var(--color-violet) 14%, transparent);
		color: var(--color-violet);
	}
	.verb.other {
		background: var(--bg-elevated);
		color: var(--text-secondary);
	}
	.endpoint .path {
		padding: 3px 9px;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--bg-primary);
		color: var(--text-primary);
		font-size: 12px;
		font-weight: 600;
		word-break: break-all;
	}
	.auth-tag {
		padding: 3px 9px;
		border: 1px solid var(--border);
		border-radius: 999px;
		color: var(--text-muted);
		font-size: 12px;
		font-weight: 600;
	}
	.auth-tag[data-level='session'] {
		color: var(--accent);
		border-color: var(--accent-soft);
	}
	.auth-tag[data-level='admin'] {
		color: var(--color-warning-fg);
		border-color: var(--color-warning-border);
	}
	.auth-tag[data-level='public'] {
		color: var(--color-success);
		border-color: var(--color-success-border);
	}
	.summary {
		margin: 0;
		font-size: 14px;
		font-weight: 500;
		color: var(--text-primary);
	}
	.description {
		margin: 5px 0 0;
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.65;
	}
	.notes {
		margin: var(--space-3) 0 0;
		padding: 10px 12px;
		border: 1px dashed var(--border);
		border-radius: var(--radius-md);
		color: var(--text-secondary);
		font-size: 12px;
		font-style: italic;
	}

	.endpoint h4 {
		margin: var(--space-4) 0 9px;
		padding-bottom: 6px;
		color: var(--text-muted);
		font-size: 12px;
		font-weight: 700;
		border-bottom: 1px solid var(--border);
	}

	.fields {
		display: grid;
		gap: 6px;
	}
	.fields-head,
	.field-row {
		display: grid;
		grid-template-columns: 1.1fr 1.3fr 2fr;
		gap: var(--space-3);
		padding: 7px 9px;
		font-size: 12px;
	}
	.fields-head {
		color: var(--text-muted);
		font-size: 12px;
		font-weight: 700;
		border-bottom: 1px solid var(--border);
	}
	.field-row {
		border-radius: var(--radius-md);
	}
	.field-row:hover {
		background: var(--bg-secondary);
	}
	.field-name code {
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--bg-elevated);
		color: var(--text-primary);
		font-size: 12px;
	}
	.field-name .req {
		margin-left: 6px;
		padding: 1px 6px;
		border-radius: 999px;
		background: var(--accent-subtle);
		color: var(--accent);
		font-size: 12px;
		font-weight: 700;
	}
	.field-type {
		color: var(--text-secondary);
	}
	.enum {
		display: inline-block;
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--bg-elevated);
		color: var(--accent);
		font-size: 12px;
		font-weight: 600;
	}
	.enum-values {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
	}
	.enum-values li {
		padding: 1px 6px;
		border: 1px solid var(--border);
		border-radius: var(--radius-full);
		color: var(--text-secondary);
		font-family: var(--font-mono);
		font-size: 12px;
	}
	.field-desc {
		color: var(--text-secondary);
		font-size: 12px;
		line-height: 1.55;
	}

	.panel-nav {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-3);
		margin-top: var(--space-3);
	}
	.pager {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		padding: 12px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--bg-card);
		color: var(--text-secondary);
		font-size: 12px;
		text-align: left;
		cursor: pointer;
		transition: all var(--transition-fast);
	}
	.pager :global(svg) {
		width: 16px;
		height: 16px;
		flex: none;
	}
	.pager span {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.pager small {
		color: var(--text-muted);
		font-size: 12px;
	}
	.pager strong {
		color: var(--text-primary);
		font-size: 13px;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pager.next {
		justify-content: flex-end;
		text-align: right;
	}
	.pager:hover:not(:disabled) {
		border-color: var(--border-hover);
		color: var(--accent);
	}
	.pager:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	@media (max-width: 720px) {
		.intro {
			grid-template-columns: 1fr;
			padding: var(--space-4);
		}
		.intro-top {
			flex-direction: column;
		}
		.intro-actions {
			width: 100%;
		}
		.badge-link,
		.copy-btn {
			flex: 1;
			justify-content: center;
		}
		.tab {
			padding: 8px 10px;
		}
		.fields-head {
			display: none;
		}
		.field-row {
			grid-template-columns: 1fr;
			gap: 4px;
		}
		.panel-nav {
			grid-template-columns: 1fr;
		}
		.endpoint {
			padding: var(--space-3);
		}
	}

	.badge-link,
	.copy-btn {
		min-height: 36px;
		border-radius: var(--radius-full);
		padding: 0 var(--space-4);
	}
	.intro,
	.endpoint {
		border-color: var(--md-outline-variant);
	}
	.tabs {
		flex-wrap: nowrap;
		gap: 0;
		padding: 0;
		overflow-x: auto;
		border: 0;
		border-bottom: 1px solid var(--md-outline-variant);
		border-radius: 0;
		background: transparent;
	}
	.tab {
		min-height: 48px;
		border-bottom: 3px solid transparent;
		border-radius: 0;
		font-size: 14px;
	}
	.tab.active {
		border-bottom-color: var(--md-primary);
		background: transparent;
		color: var(--md-primary);
		box-shadow: none;
	}
	.tab.active .tab-count {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.code-block {
		background: var(--md-surface-container);
	}
</style>