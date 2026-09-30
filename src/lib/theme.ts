// Colour theme: 'system' means no data-theme on <html>, so daisyUI's prefersdark
// media query picks tebesir or karatahta from the OS setting.
export type Theme = 'system' | 'tebesir' | 'karatahta';

export function themeFromCookie(value: string | undefined): Theme {
	return value === 'tebesir' || value === 'karatahta' ? value : 'system';
}

/** Calls `cb` whenever the effective theme may have changed: an explicit toggle or an OS switch. */
export function onThemeChange(cb: () => void): () => void {
	const observer = new MutationObserver(cb);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
	const media = matchMedia('(prefers-color-scheme: dark)');
	media.addEventListener('change', cb);
	return () => {
		observer.disconnect();
		media.removeEventListener('change', cb);
	};
}
