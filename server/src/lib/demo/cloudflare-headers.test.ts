import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

vi.mock('$lib/server/bootstrap', () => ({ bootstrap: vi.fn() }));

import { DEMO_FRAME_ANCESTORS_CSP } from '../../hooks.server';

const HEADERS_PATH = resolve(import.meta.dirname, '../../../../deploy/cloudflare/_headers');

function parseCloudflareHeaders(content: string): {
	sections: Map<string, Map<string, string>>;
	headerLines: string[];
} {
	const sections = new Map<string, Map<string, string>>();
	const headerLines: string[] = [];
	let current: Map<string, string> | null = null;

	for (const rawLine of content.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith('#')) continue;

		if (!/^\s/.test(rawLine)) {
			current = new Map<string, string>();
			sections.set(trimmed, current);
			continue;
		}

		expect(current, `header line outside a path section: ${rawLine}`).not.toBeNull();
		const colonIdx = trimmed.indexOf(':');
		expect(colonIdx, `invalid header line (missing ':'): ${rawLine}`).toBeGreaterThan(0);

		const name = trimmed.slice(0, colonIdx).trim();
		const value = trimmed.slice(colonIdx + 1).trim();
		expect(name.length, `empty header name: ${rawLine}`).toBeGreaterThan(0);
		expect(value.length, `empty header value: ${rawLine}`).toBeGreaterThan(0);

		current!.set(name.toLowerCase(), value);
		headerLines.push(rawLine);
	}

	return { sections, headerLines };
}

describe('deploy/cloudflare/_headers', () => {
	const raw = readFileSync(HEADERS_PATH, 'utf8');
	const { sections, headerLines } = parseCloudflareHeaders(raw);

	it('does not set X-Frame-Options anywhere', () => {
		expect(raw).not.toMatch(/x-frame-options/i);
	});

	it('sets Content-Security-Policy on /* matching DEMO_FRAME_ANCESTORS_CSP', () => {
		const root = sections.get('/*');
		expect(root).toBeDefined();

		const csp = root!.get('content-security-policy');
		expect(csp).toBe(DEMO_FRAME_ANCESTORS_CSP);

		const tokens = csp!.trim().split(/\s+/);
		expect(tokens[0]).toBe('frame-ancestors');

		const sources = tokens.slice(1);
		expect(sources).toEqual([
			"'self'",
			'https://hamzaalsarakbi.com',
			'https://www.hamzaalsarakbi.com',
			'http://localhost:*',
			'http://127.0.0.1:*'
		]);
		for (const forbidden of ['*', 'http:', 'https:']) {
			expect(sources).not.toContain(forbidden);
		}
	});

	it('preserves security headers on /* and immutable caching on /_app/immutable/*', () => {
		const root = sections.get('/*');
		expect(root?.get('x-content-type-options')).toBe('nosniff');
		expect(root?.get('referrer-policy')).toBe('same-origin');
		expect(root?.get('permissions-policy')).toBe('camera=(), microphone=(), geolocation=()');

		const immutable = sections.get('/_app/immutable/*');
		expect(immutable?.get('cache-control')).toBe('public, max-age=31536000, immutable');
	});

	it('obeys Cloudflare _headers line constraints', () => {
		expect(headerLines.length).toBeGreaterThan(0);
		for (const line of headerLines) {
			expect(line.length).toBeLessThanOrEqual(2000);
			expect(line).not.toContain('\n');
			expect(line).not.toContain('\r');
		}
	});
});
