/** Promise-based replacement for window.confirm(), rendered by ConfirmDialog. */
import { writable } from 'svelte/store';

export interface ConfirmRequest {
	title: string;
	body?: string;
	confirmLabel: string;
	cancelLabel: string;
	danger?: boolean;
	resolve: (confirmed: boolean) => void;
}

export const confirmRequest = writable<ConfirmRequest | null>(null);

export function confirmDialog(options: Omit<ConfirmRequest, 'resolve'>): Promise<boolean> {
	return new Promise((resolve) => confirmRequest.set({ ...options, resolve }));
}
