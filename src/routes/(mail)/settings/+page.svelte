<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { onMount } from 'svelte';
	import { t, type Locale } from '$lib/i18n';
	import Icon from '$lib/components/Icon.svelte';
	import { themeMode } from '$lib/theme';
	import { confirmDialog } from '$lib/confirm';
	import LanguagePicker from '$lib/components/LanguagePicker.svelte';

	let { data, form } = $props();
	const tt = (key: string, params?: Record<string, string | number>) =>
		t(data.locale as Locale, key, params);

	let showPasswords = $state(false);
	let profileSaving = $state(false);
	let passwordSaving = $state(false);
	let keySaving = $state(false);

	let storage = $state<{ used_bytes: number; quota_bytes: number; message_count: number; quota_messages: number } | null>(null);
	let storageLoading = $state(true);
	let storageError = $state<string | null>(null);

	function formatBytes(bytes: number): string {
		if (!bytes || bytes <= 0) return '0 B';
		const units = ['B', 'KB', 'MB', 'GB'];
		const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
		return `${(bytes / 1024 ** i).toFixed(i ? 1 : 0)} ${units[i]}`;
	}

	function formatCount(n: number): string {
		return new Intl.NumberFormat('en-US').format(n);
	}

	async function loadStorage() {
		storageLoading = true;
		storageError = null;
		try {
			const response = await fetch('/api/storage', { headers: { accept: 'application/json' } });
			if (!response.ok) throw new Error(tt('settings.storageError'));
			storage = await response.json();
		} catch (err) {
			storageError = err instanceof Error ? err.message : tt('settings.storageError');
		} finally {
			storageLoading = false;
		}
	}

	onMount(loadStorage);

	let usedRatio = $derived.by(() => {
		if (!storage || !storage.quota_bytes) return 0;
		return Math.min(1, storage.used_bytes / storage.quota_bytes);
	});
	let messageRatio = $derived.by(() => {
		if (!storage || !storage.quota_messages) return 0;
		return Math.min(1, storage.message_count / storage.quota_messages);
	});
	let overallRatio = $derived(Math.max(usedRatio, messageRatio));
	let usageLevel = $derived<'ok' | 'warn' | 'high'>(overallRatio >= 0.85 ? 'high' : overallRatio >= 0.6 ? 'warn' : 'ok');
</script>

<svelte:head><title>{tt('settings.title')} · {tt('common.brandName')}</title></svelte:head>

<section class="mail-page">
	<header class="list-toolbar">
		<h1>{tt('settings.title')}</h1>
	</header>

	<div class="page-body">
		<p class="page-intro">{tt('settings.subtitle')}</p>

		<div class="settings-grid">
			<aside class="overview card">
				<div class="account-mark" aria-hidden="true">
					<Icon name="person" size={28} />
				</div>
				<div>
					<h2>{data.displayName || data.user.email.split('@')[0]}</h2>
					<p>{data.user.email}</p>
				</div>
				<div class="account-details">
					<div><span>{tt('settings.roleLabel')}</span><strong>{data.user.role === 'admin' ? tt('settings.roleAdmin') : tt('settings.roleUser')}</strong></div>
					<div><span>{tt('settings.memberSince')}</span><strong>{new Date(data.createdAt).toLocaleDateString()}</strong></div>
					<div><span>{tt('settings.mailboxStatusLabel')}</span><strong>{tt('settings.mailboxActive')}</strong></div>
				</div>
			</aside>

			<div class="sections">
				<section class="card setting-card">
					<div class="section-heading">
						<div class="section-icon" aria-hidden="true"><Icon name="light_mode" /></div>
						<div><h2>{tt('settings.appearanceHeading')}</h2><p>{tt('settings.appearanceSubtitle')}</p></div>
					</div>
					<div class="appearance">
						<div class="segmented" role="group" aria-label={tt('settings.appearanceHeading')}>
							{#each ['system', 'light', 'dark'] as const as mode (mode)}
								<button type="button" class:active={$themeMode === mode} aria-pressed={$themeMode === mode} onclick={() => themeMode.choose(mode)}>{tt(`theme.${mode}`)}</button>
							{/each}
						</div>
						<LanguagePicker locale={data.locale as Locale} />
					</div>
				</section>

				<section class="card setting-card">
					<div class="section-heading">
						<div class="section-icon" aria-hidden="true">
							<Icon name="person" />
						</div>
						<div><h2>{tt('settings.profileHeading')}</h2><p>{tt('settings.profileSubtitle')}</p></div>
					</div>

					<form method="POST" action="?/profile" use:enhance={() => {
						profileSaving = true;
						return async ({ update, result }) => {
							await update();
							profileSaving = false;
							if (result.type === 'success') await invalidateAll();
						};
					}}>
						<label class="field">
							<span>{tt('settings.displayNameLabel')}</span>
							<input name="display_name" type="text" maxlength="80" value={form?.action === 'profile' && form?.displayName !== undefined ? form.displayName : data.displayName} placeholder={tt('auth.displayNamePlaceholder')} autocomplete="name" />
						</label>
						{#if form?.action === 'profile' && form?.error}<div class="alert error" role="alert">{form.error}</div>{/if}
						{#if form?.action === 'profile' && form?.success}<div class="alert success" role="status">{form.success}</div>{/if}
						<div class="form-actions"><button class="btn btn-primary" type="submit" disabled={profileSaving}>{profileSaving ? tt('common.saving') : tt('settings.saveProfile')}</button></div>
					</form>
				</section>

				<section class="card setting-card">
					<div class="section-heading">
						<div class="section-icon" aria-hidden="true">
							<Icon name="lock" />
						</div>
						<div><h2>{tt('settings.passwordHeading')}</h2><p>{tt('settings.passwordSubtitle')}</p></div>
					</div>

					<form method="POST" action="?/password" use:enhance={() => {
						passwordSaving = true;
						return async ({ update, result }) => {
							await update({ reset: result.type === 'success' });
							passwordSaving = false;
						};
					}}>
						<div class="password-grid">
							<label class="field full">
								<span>{tt('settings.currentPassword')}</span>
								<input name="current_password" type={showPasswords ? 'text' : 'password'} required autocomplete="current-password" />
							</label>
							<label class="field">
								<span>{tt('settings.newPassword')}</span>
								<input name="new_password" type={showPasswords ? 'text' : 'password'} minlength="6" maxlength="256" required autocomplete="new-password" />
							</label>
							<label class="field">
								<span>{tt('settings.confirmPassword')}</span>
								<input name="confirm_password" type={showPasswords ? 'text' : 'password'} minlength="6" maxlength="256" required autocomplete="new-password" />
							</label>
						</div>
						<label class="toggle"><input type="checkbox" bind:checked={showPasswords} /><span>{tt('settings.showPasswords')}</span></label>
						{#if form?.action === 'password' && form?.error}<div class="alert error" role="alert">{form.error}</div>{/if}
						{#if form?.action === 'password' && form?.success}<div class="alert success" role="status">{form.success}</div>{/if}
						<div class="form-actions"><button class="btn btn-primary" type="submit" disabled={passwordSaving}>{passwordSaving ? tt('common.saving') : tt('settings.changePassword')}</button></div>
					</form>
				</section>

				{#if data.user.role === 'admin'}
								<a class="admin-link card" href="/admin/users">
									<div class="section-icon"><Icon name="group" /></div>
									<div><strong>{tt('admin.users.title')}</strong><span>{tt('admin.users.subtitle')}</span></div>
									<Icon name="chevron_right" class="arrow" />
								</a>
							{/if}

							{#if data.user.role === 'admin'}
							<section class="card setting-card">
								<div class="section-heading">
									<div class="section-icon" aria-hidden="true"><Icon name="lock" /></div>
									<div><h2>{tt('settings.apiKeysHeading')}</h2><p>{tt('settings.apiKeysSubtitle')}</p></div>
								</div>

								{#if form?.action === 'createKey' && form?.newKey}
									<div class="alert success new-key-alert" role="status">
										<p>{tt('settings.apiKeyCopyNow')}</p>
										<code class="new-key">{form.newKey}</code>
									</div>
								{/if}

								{#if data.apiKeys.length}
									<ul class="key-list">
										{#each data.apiKeys as key (key.id)}
											<li>
												<div>
													<strong>{key.name}</strong>
													<span>…{key.hint} · {key.scopes}</span>
													<span>{key.last_used_at ? tt('settings.apiKeyLastUsed', { date: new Date(key.last_used_at).toLocaleString() }) : tt('settings.apiKeyNeverUsed')}</span>
												</div>
												<form method="POST" action="?/revokeKey" use:enhance={async ({ cancel }) => {
													const ok = await confirmDialog({ title: tt('settings.apiKeyRevoke'), body: tt('settings.apiKeyRevokeConfirm', { name: key.name }), confirmLabel: tt('settings.apiKeyRevoke'), cancelLabel: tt('common.cancel'), danger: true });
													if (!ok) cancel();
												}}>
													<input type="hidden" name="id" value={key.id} />
													<button class="btn btn-text" type="submit">{tt('settings.apiKeyRevoke')}</button>
												</form>
											</li>
										{/each}
									</ul>
								{/if}

								<form method="POST" action="?/createKey" use:enhance={() => {
									keySaving = true;
									return async ({ update, result }) => {
										await update({ reset: result.type === 'success' });
										keySaving = false;
									};
								}}>
									<label class="field"><span>{tt('settings.apiKeyName')}</span><input name="name" type="text" maxlength="60" required autocomplete="off" /></label>
									<div class="scopes">
										<label class="toggle"><input type="checkbox" name="scopes" value="mail.insert" /><span>{tt('settings.apiScopeInsert')}</span></label>
										<label class="toggle"><input type="checkbox" name="scopes" value="mail.send" /><span>{tt('settings.apiScopeSend')}</span></label>
										<label class="toggle"><input type="checkbox" name="scopes" value="mail.read" /><span>{tt('settings.apiScopeRead')}</span></label>
										<label class="toggle"><input type="checkbox" name="scopes" value="mail.modify" /><span>{tt('settings.apiScopeModify')}</span></label>
									</div>
									<label class="field"><span>{tt('settings.currentPassword')}</span><input name="current_password" type="password" required autocomplete="current-password" /></label>
									{#if form?.action === 'createKey' && form?.error}<div class="alert error" role="alert">{form.error}</div>{/if}
									<div class="form-actions"><button class="btn btn-primary" type="submit" disabled={keySaving}>{keySaving ? tt('common.saving') : tt('settings.apiKeyCreate')}</button></div>
								</form>
							</section>
							{/if}

							<section class="card setting-card storage-card">
								<div class="section-heading">
									<div class="section-icon" aria-hidden="true">
										<Icon name="cloud" />
									</div>
									<div><h2>{tt('settings.storageHeading')}</h2><p>{tt('settings.storageSubtitle')}</p></div>
								</div>

								{#if storageLoading}
									<div class="storage-loading">{tt('common.loading')}</div>
								{:else if storageError}
									<div class="alert error" role="alert">{storageError} <button class="link-btn" type="button" onclick={loadStorage}>{tt('common.retry')}</button></div>
								{:else if storage}
									<div class="storage-metric">
										<div class="metric-head">
											<strong>{formatBytes(storage.used_bytes)} <span class="of">of</span> {storage.quota_bytes ? formatBytes(storage.quota_bytes) : tt('settings.storageQuotaUnlimited')}</strong>
											<span class="pct">{Math.round(overallRatio * 100)}%</span>
										</div>
										<div class="bar" data-level={usageLevel}>
											<div class="bar-fill" style="width: {Math.round(usedRatio * 100)}%"></div>
										</div>
										<div class="metric-sub">
											<span>{formatCount(storage.message_count)} / {storage.quota_messages ? formatCount(storage.quota_messages) : '∞'} {tt('settings.storageMessagesLabel')}</span>
											<span class="dot" aria-hidden="true">·</span>
											<span>{storage.quota_bytes ? tt('settings.storageRemaining', { remaining: formatBytes(Math.max(storage.quota_bytes - storage.used_bytes, 0)) }) : tt('settings.storageQuotaUnlimited')}</span>
										</div>
									</div>

									{#if usageLevel === 'high'}
										<div class="alert error" role="alert">
											{tt('mail.storageCritical')}
										</div>
									{:else if usageLevel === 'warn'}
										<div class="alert warn" role="status">
											{tt('mail.storageHigh')}
										</div>
									{/if}
								{/if}
							</section>

						</div>
					</div>
	</div>
</section>

<style>
	.account-mark {
		display: grid;
		place-items: center;
		width: 56px;
		height: 56px;
		margin-bottom: var(--space-4);
		border-radius: 50%;
		background: var(--md-primary-container);
		color: var(--md-on-primary-container);
	}
	.overview h2 {
		margin: 0;
		font-size: 18px;
		font-weight: 500;
		word-break: break-word;
	}
	.overview p {
		margin: 2px 0 0;
		color: var(--md-on-surface-variant);
		word-break: break-all;
	}
	.account-details {
		display: grid;
		gap: var(--space-3);
		margin-top: var(--space-5);
		padding-top: var(--space-4);
		border-top: 1px solid var(--md-outline-variant);
	}
	.account-details div {
		display: grid;
		gap: 2px;
	}
	.account-details span {
		color: var(--md-on-surface-variant);
		font-size: 12px;
	}
	.setting-card {
		padding: var(--space-5);
	}
	.section-heading {
		display: flex;
		align-items: flex-start;
		gap: var(--space-3);
		margin-bottom: var(--space-4);
	}
	.section-icon {
		display: grid;
		place-items: center;
		flex: none;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.section-heading h2 {
		margin: 0;
		font-size: 16px;
		font-weight: 500;
	}
	.section-heading p {
		margin: 2px 0 0;
		color: var(--md-on-surface-variant);
		font-size: 13px;
	}
	.appearance {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.segmented {
		display: inline-flex;
		overflow: hidden;
		border: 1px solid var(--md-outline);
		border-radius: var(--radius-full);
	}
	.segmented button {
		min-height: 40px;
		padding: 0 var(--space-4);
		font-weight: 500;
	}
	.segmented button + button {
		border-left: 1px solid var(--md-outline);
	}
	.segmented button.active {
		background: var(--md-secondary-container);
		color: var(--md-on-secondary-container);
	}
	.admin-link {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-4) var(--space-5);
	}
	.admin-link:hover {
		background: var(--md-hover);
	}
	.admin-link > div:nth-child(2) {
		display: grid;
		flex: 1;
		min-width: 0;
	}
	.admin-link strong {
		font-weight: 500;
	}
	.admin-link span {
		color: var(--md-on-surface-variant);
		font-size: 13px;
	}
	.password-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-3);
	}
	.password-grid .full {
		grid-column: 1 / -1;
	}
	.toggle {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		margin-top: var(--space-4);
		cursor: pointer;
	}
	.key-list {
		list-style: none;
		margin: 0 0 var(--space-4);
		padding: 0;
		display: grid;
		gap: var(--space-3);
	}
	.key-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.key-list li > div {
		display: grid;
		min-width: 0;
	}
	.key-list span {
		color: var(--md-on-surface-variant);
		font-size: 12px;
	}
	.new-key-alert {
		display: block;
		margin: 0 0 var(--space-4);
	}
	.new-key-alert p {
		margin: 0 0 var(--space-2);
	}
	.new-key {
		display: block;
		word-break: break-all;
		user-select: all;
	}
	.scopes {
		display: grid;
		margin-bottom: var(--space-3);
	}
	.form-actions {
		display: flex;
		justify-content: flex-end;
		margin-top: var(--space-4);
	}
	.alert {
		margin-top: var(--space-3);
	}
	.storage-metric {
		display: grid;
		gap: var(--space-3);
	}
	.metric-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.metric-head .of,
	.metric-head .pct,
	.metric-sub,
	.storage-loading {
		color: var(--md-on-surface-variant);
		font-weight: 400;
		font-size: 13px;
	}
	.bar {
		height: 8px;
		overflow: hidden;
		border-radius: var(--radius-full);
		background: var(--md-surface-container-highest);
	}
	.bar-fill {
		height: 100%;
		border-radius: var(--radius-full);
		background: var(--md-primary);
		transition: width 0.35s var(--ease-standard);
	}
	.bar[data-level='warn'] .bar-fill {
		background: var(--color-warning);
	}
	.bar[data-level='high'] .bar-fill {
		background: var(--md-error);
	}
	.metric-sub {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.link-btn {
		margin-left: var(--space-2);
		text-decoration: underline;
	}
	@media (max-width: 800px) {
		.account-mark {
			margin: 0;
		}
		.account-details {
			grid-column: 1 / -1;
			grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
		}
	}
	@media (max-width: 560px) {
		.setting-card,
		.password-grid {
			grid-template-columns: 1fr;
		}
		.password-grid .full {
			grid-column: auto;
		}
	}

	/* Cards flow into as many equal columns as the panel holds. */
	.settings-grid {
		columns: 400px;
		column-gap: var(--space-4);
	}
	.sections {
		display: contents;
	}
	.overview,
	.admin-link,
	.setting-card {
		break-inside: avoid;
		margin: 0 0 var(--space-4);
	}
	.overview {
		padding: var(--space-5);
		border: 0;
		background: var(--md-surface-container-low);
	}
</style>
