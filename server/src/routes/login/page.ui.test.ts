import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/svelte';

const webauthnMock = vi.hoisted(() => ({
	startAuthentication: vi.fn(),
	startRegistration: vi.fn()
}));

vi.mock('@simplewebauthn/browser', () => ({
	startAuthentication: (...args: unknown[]) => webauthnMock.startAuthentication(...args),
	startRegistration: (...args: unknown[]) => webauthnMock.startRegistration(...args)
}));

import LoginPage from './+page.svelte';

function stubLocation(search = '') {
	const loc = {
		href: `https://golem.local/login${search}`,
		pathname: '/login',
		hostname: 'golem.local',
		search
	};
	vi.stubGlobal('location', loc);
	return loc;
}

function jsonResp(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal('isSecureContext', true);
	vi.stubGlobal('PublicKeyCredential', function () {});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('login/+page.svelte (passkey vault)', () => {
	it('renders passwordless Sign in with passkey button when passkeys exist and signs in', async () => {
		const loc = stubLocation('?redirect=%2Ficons');
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url === '/api/auth/status') {
				return jsonResp({ authEnabled: true, authed: false, passkeyCount: 1, passkeys: [] });
			}
			if (url === '/api/auth/passkey/login/options') {
				return jsonResp({ challengeId: 'c1', options: { challenge: 'abc' } });
			}
			if (url === '/api/auth/passkey/login/verify') {
				return jsonResp({ ok: true });
			}
			return jsonResp({}, 404);
		});
		vi.stubGlobal('fetch', fetchMock);
		webauthnMock.startAuthentication.mockResolvedValue({ id: 'pk-1' });

		const { container } = render(LoginPage);
		expect(container.querySelector('input[type="password"]')).toBeNull();

		const btn = await screen.findByRole('button', { name: 'Sign in with passkey' });
		await fireEvent.click(btn);

		await waitFor(() => expect(webauthnMock.startAuthentication).toHaveBeenCalledOnce());
		await waitFor(() => expect(loc.href).toBe('/icons'), { timeout: 1500 });
	});

	it.each(['//evil.com', 'https://evil.com'])(
		'rejects unsafe redirect %s and falls back to /',
		async (unsafe) => {
			const loc = stubLocation(`?redirect=${encodeURIComponent(unsafe)}`);
			vi.stubGlobal(
				'fetch',
				vi.fn(async (input: RequestInfo | URL) => {
					const url = String(input);
					if (url === '/api/auth/status') {
						return jsonResp({ authEnabled: true, authed: false, passkeyCount: 1, passkeys: [] });
					}
					if (url === '/api/auth/passkey/login/options') {
						return jsonResp({ challengeId: 'c1', options: { challenge: 'abc' } });
					}
					return jsonResp({ ok: true });
				})
			);
			webauthnMock.startAuthentication.mockResolvedValue({ id: 'pk-1' });

			render(LoginPage);
			const btn = await screen.findByRole('button', { name: 'Sign in with passkey' });
			await fireEvent.click(btn);

			await waitFor(() => expect(loc.href).toBe('/'), { timeout: 1500 });
		}
	);

	it('shows Register passkey when zero passkeys exist and handles insecure context gracefully', async () => {
		stubLocation('');
		vi.stubGlobal('isSecureContext', false);
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				jsonResp({ authEnabled: false, authed: true, passkeyCount: 0, passkeys: [] })
			)
		);

		render(LoginPage);
		const btn = await screen.findByRole('button', { name: 'Register passkey' });
		await fireEvent.click(btn);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent(
				'WebAuthn passkeys require a secure context'
			)
		);
	});

	it('shows error alert when passkey verification fails', async () => {
		stubLocation('');
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url === '/api/auth/status') {
					return jsonResp({ authEnabled: true, authed: false, passkeyCount: 1, passkeys: [] });
				}
				if (url === '/api/auth/passkey/login/options') {
					return jsonResp({ challengeId: 'c1', options: { challenge: 'abc' } });
				}
				return jsonResp({ message: 'failed' }, 401);
			})
		);
		webauthnMock.startAuthentication.mockResolvedValue({ id: 'pk-1' });

		render(LoginPage);
		const btn = await screen.findByRole('button', { name: 'Sign in with passkey' });
		await fireEvent.click(btn);

		await waitFor(() =>
			expect(screen.getByRole('alert')).toHaveTextContent('Passkey verification failed')
		);
		expect(btn).toBeEnabled();
	});
});
