import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import Layout from './+layout.svelte';

describe('+layout.svelte', () => {
	it('renders children and build stamp footer with formatted local timestamp after mount', async () => {
		const children = createRawSnippet(() => ({
			render: () => '<main data-testid="slot-child">Dashboard body</main>'
		}));

		const expectedLocal = new Date('2026-01-01T00:00:00.000Z').toLocaleString(undefined, {
			year: 'numeric',
			month: 'short',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit'
		});

		const { container } = render(Layout, { props: { children } });

		expect(screen.getByTestId('slot-child')).toHaveTextContent('Dashboard body');
		const footer = container.querySelector('footer.build-stamp');
		expect(footer).not.toBeNull();
		expect(footer).toHaveAttribute('title', 'Built 2026-01-01T00:00:00.000Z');
		await waitFor(() => {
			expect(footer).toHaveTextContent(`build ${expectedLocal}`);
		});
	});
});
