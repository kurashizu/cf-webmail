// Add a message straight into the caller's own inbox: nothing is sent, so no
// Resend call and no daily send slot. Meant for scripts, e.g. a website's
// contact form. `from` is whatever the caller says it is, which is safe only
// because it can never reach anyone else's mailbox.
import type { RequestHandler } from './$types';
import { error, json } from '@sveltejs/kit';
import { bumpFolderOnReceive, getAccountStorageBackend, insertMessage, uuid } from '$lib/server/db/queries';
import { StorageQuotaError, addStorageUsed, assertQuota } from '$lib/server/db/storage';
import { getStorage } from '$lib/server/storage';
import { auditAsync } from '$lib/server/audit/log';

const MAX_SUBJECT = 300;
const MAX_BODY = 200_000;
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

export const POST: RequestHandler = async ({ locals, platform, request }) => {
	if (!locals.user) throw error(401, 'Unauthorized');
	const body = (await request.json().catch(() => null)) as {
		from?: { address?: unknown; name?: unknown };
		subject?: unknown;
		text?: unknown;
		html?: unknown;
	} | null;
	if (!body) throw error(400, 'Send a JSON body.');

	const str = (value: unknown) => (typeof value === 'string' ? value : '');
	const oneLine = (value: unknown) => str(value).replace(/[\r\n\t]+/g, ' ').trim();
	const address = oneLine(body.from?.address).toLowerCase();
	const name = oneLine(body.from?.name).slice(0, 100);
	const subject = oneLine(body.subject);
	const text = str(body.text);
	const html = str(body.html);

	if (address.length > 254 || !EMAIL.test(address)) throw error(400, 'from.address must be an email address.');
	if (!subject || subject.length > MAX_SUBJECT) throw error(400, `subject is required, up to ${MAX_SUBJECT} characters.`);
	if (!text && !html) throw error(400, 'text or html is required.');
	if (text.length + html.length > MAX_BODY) throw error(413, 'Message body is too large.');

	const env = platform!.env;
	const { accountId, email } = locals.user;
	const size = new TextEncoder().encode(text + html).byteLength;
	try {
		await assertQuota(env.DB, accountId, size, 1);
	} catch (err) {
		if (err instanceof StorageQuotaError) throw error(413, 'Mailbox is over quota.');
		throw err;
	}

	const storage = getStorage(await getAccountStorageBackend(env.DB, accountId), env);
	if (!storage) throw error(503, 'Message storage is unavailable');

	const id = uuid();
	const receivedAt = Date.now();
	const messageId = `<${id}@${env.MAIL_DOMAIN || 'krsz.in'}>`;
	const bodyTextKey = `bodies/${accountId}/INBOX/${id}.txt`;
	const bodyHtmlKey = html ? `bodies/${accountId}/INBOX/${id}.html` : null;
	await storage.put(bodyTextKey, text, { httpMetadata: { contentType: 'text/plain; charset=utf-8' } });
	if (bodyHtmlKey) {
		await storage.put(bodyHtmlKey, html, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
	}
	await insertMessage(env.DB, {
		id,
		accountId,
		folder: 'INBOX',
		direction: 'inbound',
		messageId,
		threadId: messageId,
		fromAddr: address,
		fromName: name || null,
		toAddrs: [{ addr: email, name: null }],
		subject,
		preview: text.replace(/\s+/g, ' ').trim().slice(0, 200),
		bodyTextKey,
		bodyHtmlKey,
		size,
		receivedAt
	});
	await addStorageUsed(env.DB, accountId, size);
	await bumpFolderOnReceive(env.DB, accountId, 'INBOX', receivedAt);
	auditAsync(platform!.context, env.DB, {
		accountId,
		actorEmail: email,
		event: 'message_insert',
		detail: { id, from: address }
	});

	return json({ ok: true, id }, { status: 201 });
};
