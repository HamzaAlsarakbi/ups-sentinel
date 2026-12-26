import { describe, it, expect, beforeEach, vi } from 'vitest';
import { APP_LOGOS, getLogoById, getStoredLogo, saveStoredLogo, applyLogoFavicon } from './icons';

beforeEach(() => {
	window.localStorage.clear();
	document.head.innerHTML = '';
	vi.restoreAllMocks();
});

describe('icons helpers', () => {
	it('resolves known logo IDs and falls back to the first logo for unknown or nullish IDs', () => {
		expect(getLogoById('sentinel-arc').name).toBe('Sentinel Arc');
		expect(getLogoById('does-not-exist').id).toBe(APP_LOGOS[0].id);
		expect(getLogoById(null).id).toBe(APP_LOGOS[0].id);
		expect(getLogoById(undefined).id).toBe(APP_LOGOS[0].id);
	});

	it('persists logo selection to localStorage and updates the document favicon', () => {
		expect(getStoredLogo().id).toBe(APP_LOGOS[0].id);

		const saved = saveStoredLogo('hex-breaker');
		expect(saved.id).toBe('hex-breaker');
		expect(window.localStorage.getItem('ups-sentinel-logo')).toBe('hex-breaker');
		expect(getStoredLogo().id).toBe('hex-breaker');

		const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
		expect(link).not.toBeNull();
		expect(link?.href).toContain('data:image/svg+xml,');
		expect(decodeURIComponent(link!.href)).toContain('M18 3.2L30.8');

		// Calling applyLogoFavicon again reuses the existing <link rel="icon">.
		applyLogoFavicon(getLogoById('rack-1u'));
		expect(document.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
		expect(decodeURIComponent(link!.href)).toContain('rect x="6" y="11"');
	});

	it('falls back cleanly when localStorage throws', () => {
		vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new Error('blocked');
		});
		expect(getStoredLogo().id).toBe(APP_LOGOS[0].id);
		expect(saveStoredLogo('dual-bus-relay').id).toBe('dual-bus-relay');
	});
});
