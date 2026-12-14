/** Light / dark / follow-system preference, mirrored in a cookie so SSR can
 * stamp <html data-theme> before first paint. */
import { writable, type Readable } from 'svelte/store';

export type ThemeMode = 'system' | 'light' | 'dark';
export const THEME_COOKIE = 'krsz-theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function readMode(): ThemeMode {
	const value = document.documentElement.dataset.theme;
	return value === 'light' || value === 'dark' ? value : 'system';
}

/** Keep the browser / installed-PWA title bar on the same colour as the app. */
function syncThemeColor(mode: ThemeMode) {
	for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
		const scheme = mode === 'system' ? (meta.media.includes('dark') ? 'dark' : 'light') : mode;
		meta.content = scheme === 'dark' ? '#0f1512' : '#eff5f1';
	}
}

/** For pages that are dark whatever the preference. Returns the undo. */
export function pinDarkThemeColor(): () => void {
	syncThemeColor('dark');
	return () => syncThemeColor(readMode());
}

function createThemeStore() {
	const mode = writable<ThemeMode>('system', (set) => {
		if (typeof document !== 'undefined') set(readMode());
	});

	function choose(next: ThemeMode) {
		if (next === 'system') delete document.documentElement.dataset.theme;
		else document.documentElement.dataset.theme = next;
		document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
		syncThemeColor(next);
		mode.set(next);
	}

	return { subscribe: mode.subscribe, choose };
}

export const themeMode = createThemeStore();

/** The scheme actually on screen — for content CSS can't reach (email iframe, video). */
export const isDark: Readable<boolean> = {
	subscribe(run) {
		if (typeof window === 'undefined') {
			run(false);
			return () => {};
		}
		const media = window.matchMedia(DARK_QUERY);
		let mode: ThemeMode = 'system';
		const emit = () => run(mode === 'dark' || (mode === 'system' && media.matches));
		const unsubscribe = themeMode.subscribe((value) => {
			mode = value;
			emit();
		});
		media.addEventListener('change', emit);
		return () => {
			unsubscribe();
			media.removeEventListener('change', emit);
		};
	}
};
