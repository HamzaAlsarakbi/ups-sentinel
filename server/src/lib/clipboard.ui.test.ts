import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { copyToClipboard } from './ui';

const origIsSecureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const origExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');

function setSecureContext(value: boolean) {
	Object.defineProperty(window, 'isSecureContext', {
		configurable: true,
		value
	});
}

function setClipboard(value: unknown) {
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value
	});
}

beforeEach(() => {
	document.body.innerHTML = '';
});

afterEach(() => {
	vi.restoreAllMocks();
	if (origIsSecureContext) Object.defineProperty(window, 'isSecureContext', origIsSecureContext);
	if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
	else delete (navigator as unknown as Record<string, unknown>).clipboard;
	if (origExecCommand) Object.defineProperty(document, 'execCommand', origExecCommand);
	else delete (document as unknown as Record<string, unknown>).execCommand;
});

describe('copyToClipboard', () => {
	it('uses navigator.clipboard.writeText in a secure context', async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setSecureContext(true);
		setClipboard({ writeText });

		await expect(copyToClipboard('agent-id-123')).resolves.toBe(true);
		expect(writeText).toHaveBeenCalledWith('agent-id-123');
	});

	it('falls back to execCommand when clipboard.writeText rejects', async () => {
		const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
		const execCommand = vi.fn().mockReturnValue(true);
		setSecureContext(true);
		setClipboard({ writeText });
		document.execCommand = execCommand;

		await expect(copyToClipboard('agent-id-456')).resolves.toBe(true);
		expect(writeText).toHaveBeenCalledWith('agent-id-456');
		expect(execCommand).toHaveBeenCalledWith('copy');
		expect(document.querySelector('textarea')).toBeNull();
	});

	it('uses temporary textarea fallback on plain HTTP and removes it after copy', async () => {
		setSecureContext(false);
		setClipboard(undefined);
		let copiedValue = '';
		document.execCommand = vi.fn().mockImplementation((cmd: string) => {
			if (cmd === 'copy') {
				const ta = document.querySelector('textarea');
				copiedValue = ta?.value ?? '';
				return true;
			}
			return false;
		});

		await expect(copyToClipboard('plain-http-id')).resolves.toBe(true);
		expect(copiedValue).toBe('plain-http-id');
		expect(document.querySelector('textarea')).toBeNull();
	});

	it('returns false when both clipboard API and execCommand fail', async () => {
		setSecureContext(true);
		setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
		document.execCommand = vi.fn().mockReturnValue(false);

		await expect(copyToClipboard('nope')).resolves.toBe(false);
		expect(document.querySelector('textarea')).toBeNull();

		document.execCommand = vi.fn().mockImplementation(() => {
			throw new Error('execCommand unsupported');
		});
		await expect(copyToClipboard('nope-throw')).resolves.toBe(false);
	});
});
