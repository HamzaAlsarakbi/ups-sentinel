import '@testing-library/jest-dom/vitest';

if (typeof HTMLDialogElement !== 'undefined') {
	if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
		HTMLDialogElement.prototype.showModal = function showModal() {
			this.open = true;
		};
	}
	if (typeof HTMLDialogElement.prototype.close !== 'function') {
		HTMLDialogElement.prototype.close = function close() {
			if (!this.open) return;
			this.open = false;
			this.dispatchEvent(new Event('close'));
		};
	}
}

if (typeof window !== 'undefined') {
	let hasStorage: boolean;
	try {
		hasStorage =
			typeof window.localStorage?.getItem === 'function' &&
			typeof window.localStorage?.setItem === 'function';
	} catch {
		hasStorage = false;
	}
	if (!hasStorage) {
		const map = new Map<string, string>();
		const memoryStorage: Storage = {
			get length() {
				return map.size;
			},
			clear() {
				map.clear();
			},
			getItem(key: string) {
				return map.has(key) ? (map.get(key) ?? null) : null;
			},
			key(index: number) {
				return Array.from(map.keys())[index] ?? null;
			},
			removeItem(key: string) {
				map.delete(key);
			},
			setItem(key: string, value: string) {
				map.set(key, String(value));
			}
		};
		Object.defineProperty(window, 'localStorage', {
			value: memoryStorage,
			configurable: true,
			writable: true
		});
	}
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
	window.matchMedia = () =>
		({
			matches: true,
			media: '',
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false
		}) as MediaQueryList;
}
