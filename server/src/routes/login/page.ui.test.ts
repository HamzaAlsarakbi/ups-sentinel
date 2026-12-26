import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/svelte';
import LoginPage from './+page.svelte';

function stubLocation(search = '') {
	const loc = {
		href: `http://localhost/login${search}`,
		pathname: '/login',
		search
	};
	vi.stubGlobal('location', loc);
	return loc;
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('login/+page.svelte', () => {
	it('renders password input and Sign in button, POSTs credentials, and prevents duplicate in-flight submits', async () => {
		const loc = stubLocation('');
		let resolveFetch!: (v: Response) => void;
		const fetchMock = vi.fn(
			() =>
				new Promise<Response>((resolve) => {
					resolveFetch = resolve;
				})
		);
		vi.stubGlobal('fetch', fetchMock);

		render(LoginPage);
		const input = screen.getByLabelText('Password') as HTMLInputElement;
		const btn = screen.getByRole('button', { name: 'Sign in' });
		expect(input).toHaveAttribute('type', 'password');

		await fireEvent.input(input, { target: { value: 's3cr3t' } });
		const form = btn.closest('form')!;
		await fireEvent.submit(form);

		expect(btn).toBeDisabled();
		expect(btn).toHaveTextContent('Signing in…');

		// Duplicate submit while in-flight is ignored.
		await fireEvent.submit(form);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ password: 's3cr3t' })
		});

		resolveFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }));
		await waitFor(() => expect(loc.href).toBe('/'));
	});

	it('navigates to safe ?redirect= path on 200', async () => {
		const loc = stubLocation('?redirect=%2Fclients');
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
		);

		render(LoginPage);
		await fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'pw' } });
		await fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);

		await waitFor(() => expect(loc.href).toBe('/clients'));
	});

	it.each(['//evil.com', 'https://evil.com'])(
		'rejects unsafe redirect %s and falls back to /',
		async (unsafe) => {
			const loc = stubLocation(`?redirect=${encodeURIComponent(unsafe)}`);
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }))
			);

			render(LoginPage);
			await fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);

			await waitFor(() => expect(loc.href).toBe('/'));
		}
	);

	it.each([
		{ status: 401, expected: 'Incorrect password' },
		{ status: 429, expected: 'Too many failed attempts. Wait a minute and try again.' },
		{ status: 500, expected: 'Sign in failed (HTTP 500)' }
	])('shows error message for HTTP $status and re-enables submit', async ({ status, expected }) => {
		stubLocation('');
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status })));

		render(LoginPage);
		const btn = screen.getByRole('button', { name: 'Sign in' });
		await fireEvent.submit(btn.closest('form')!);

		await waitFor(() => expect(screen.getByText(expected)).toBeInTheDocument());
		expect(btn).toBeEnabled();
		expect(btn).toHaveTextContent('Sign in');
	});

	it('shows network error when fetch throws and re-enables submit', async () => {
		stubLocation('');
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

		render(LoginPage);
		const btn = screen.getByRole('button', { name: 'Sign in' });
		await fireEvent.submit(btn.closest('form')!);

		await waitFor(() =>
			expect(screen.getByText('Network error. Could not reach the server.')).toBeInTheDocument()
		);
		expect(btn).toBeEnabled();
	});
});
