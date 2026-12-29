import type { Actions, PageServerLoad } from './$types';
import { error, fail, redirect } from '@sveltejs/kit';
import { constantTimeEqual, hashPassword, newSalt } from '$lib/server/crypto/kdf';
import {
	findAccountById,
	updateAccountPassword,
	updateAccountProfile
} from '$lib/server/db/queries';
import { destroyAllSessions, registerSession, setSessionCookie, signSession } from '$lib/server/auth/session';
import { auditAsync } from '$lib/server/audit/log';
import {
	API_SCOPES,
	MAX_KEYS_PER_ACCOUNT,
	createApiKey,
	listApiKeys,
	revokeApiKey
} from '$lib/server/auth/api-keys';

const PASSWORD_ITERATIONS = 100_000;

export const load: PageServerLoad = async ({ locals, platform }) => {
	if (!locals.user) throw redirect(303, '/login');
	const account = await findAccountById(platform!.env.DB, locals.user.accountId);
	if (!account) throw redirect(303, '/logout');

	return {
		displayName: account.display_name || '',
		createdAt: account.created_at,
		apiKeys: account.role === 'admin' ? await listApiKeys(platform!.env.DB, account.id) : []
	};
};

export const actions: Actions = {
	profile: async ({ request, locals, platform }) => {
		if (!locals.user) throw redirect(303, '/login');
		const data = await request.formData();
		const displayName = String(data.get('display_name') || '').trim();

		if (displayName.length > 80) {
			return fail(400, {
				action: 'profile',
				error: 'Display name must be 80 characters or fewer.',
				displayName
			});
		}

		await updateAccountProfile(platform!.env.DB, locals.user.accountId, displayName);
		auditAsync(platform!.context, platform!.env.DB, {
			accountId: locals.user.accountId,
			actorEmail: locals.user.email,
			event: 'profile_update'
		});
		return { action: 'profile', success: 'Profile updated.' };
	},

	createKey: async ({ request, locals, platform }) => {
		if (!locals.user) throw redirect(303, '/login');
		if (locals.user.role !== 'admin') throw error(403, 'Admin only');
		const data = await request.formData();
		const name = String(data.get('name') || '').trim();
		const scopes = API_SCOPES.filter((scope) => data.getAll('scopes').includes(scope));
		const currentPassword = String(data.get('current_password') || '');
		const bad = (status: number, error: string) => fail(status, { action: 'createKey', error });

		if (!name || name.length > 60) return bad(400, 'Give the key a name of up to 60 characters.');
		if (!scopes.length) return bad(400, 'Choose at least one permission.');

		const db = platform!.env.DB;
		const account = await findAccountById(db, locals.user.accountId);
		if (!account) return bad(404, 'Account not found.');
		// A key outlives the session that made it, so ask for the password again.
		const hash = currentPassword
			? await hashPassword(currentPassword, toBytes(account.password_salt), account.password_iters)
			: null;
		if (!hash || !constantTimeEqual(hash, account.password_hash)) return bad(401, 'Current password is incorrect.');
		if ((await listApiKeys(db, account.id)).length >= MAX_KEYS_PER_ACCOUNT) {
			return bad(409, `You can have up to ${MAX_KEYS_PER_ACCOUNT} keys. Revoke one first.`);
		}

		const { id, key } = await createApiKey(db, account.id, name, scopes);
		auditAsync(platform!.context, db, {
			accountId: account.id,
			actorEmail: account.email,
			event: 'api_key_create',
			detail: { keyId: id, name, scopes }
		});
		return { action: 'createKey', newKey: key };
	},

	revokeKey: async ({ request, locals, platform }) => {
		if (!locals.user) throw redirect(303, '/login');
		if (locals.user.role !== 'admin') throw error(403, 'Admin only');
		const id = String((await request.formData()).get('id') || '');
		if (await revokeApiKey(platform!.env.DB, locals.user.accountId, id)) {
			auditAsync(platform!.context, platform!.env.DB, {
				accountId: locals.user.accountId,
				actorEmail: locals.user.email,
				event: 'api_key_revoke',
				detail: { keyId: id }
			});
		}
		return { action: 'revokeKey' };
	},

	password: async ({ request, locals, platform, cookies, url }) => {
		if (!locals.user) throw redirect(303, '/login');
		const data = await request.formData();
		const currentPassword = String(data.get('current_password') || '');
		const newPassword = String(data.get('new_password') || '');
		const confirmPassword = String(data.get('confirm_password') || '');

		if (!currentPassword || !newPassword || !confirmPassword) {
			return fail(400, { action: 'password', error: 'Complete all password fields.' });
		}
		if (newPassword.length < 6) {
			return fail(400, { action: 'password', error: 'New password must be at least 6 characters.' });
		}
		if (newPassword.length > 256) {
			return fail(400, { action: 'password', error: 'New password is too long.' });
		}
		if (newPassword !== confirmPassword) {
			return fail(400, { action: 'password', error: 'New passwords do not match.' });
		}
		if (newPassword === currentPassword) {
			return fail(400, { action: 'password', error: 'Choose a password different from your current password.' });
		}

		const account = await findAccountById(platform!.env.DB, locals.user.accountId);
		if (!account) return fail(404, { action: 'password', error: 'Account not found.' });

		try {
			const currentHash = await hashPassword(
				currentPassword,
				toBytes(account.password_salt),
				account.password_iters
			);
			if (!constantTimeEqual(currentHash, account.password_hash)) {
				return fail(401, { action: 'password', error: 'Current password is incorrect.' });
			}
		} catch {
			return fail(401, { action: 'password', error: 'Current password is incorrect.' });
		}

		const salt = newSalt();
		const passwordHash = await hashPassword(newPassword, salt, PASSWORD_ITERATIONS);
		await updateAccountPassword(
			platform!.env.DB,
			locals.user.accountId,
			passwordHash,
			salt,
			PASSWORD_ITERATIONS
		);

		// A password change invalidates every other signed-in device — only the
		// session making this change survives, re-issued fresh below.
		await destroyAllSessions(platform!.env.DB, account.id, platform!.env.SESSIONS);

		const { token, sid } = await signSession(
			{ accountId: account.id, email: account.email, role: account.role },
			platform!.env.JWT_SECRET
		);
		await registerSession(platform!.env.DB, account.id, sid, request.headers.get('user-agent'));
		setSessionCookie(cookies, token, url);

		auditAsync(platform!.context, platform!.env.DB, {
			accountId: account.id,
			actorEmail: account.email,
			event: 'password_change'
		});

		return { action: 'password', success: 'Password changed successfully.' };
	}
};

function toBytes(value: unknown) {
	if (value instanceof Uint8Array) return value;
	if (value instanceof ArrayBuffer) return new Uint8Array(value);
	if (value && typeof value === 'object') {
		const input = value as Record<string, unknown> & { byteLength?: number; length?: number };
		const length = input.byteLength ?? input.length ?? 16;
		const output = new Uint8Array(length);
		for (let i = 0; i < length; i++) {
			output[i] = input[String(i)] != null ? Number(input[String(i)]) : 0;
		}
		return output;
	}
	throw new Error('Cannot coerce password salt');
}
