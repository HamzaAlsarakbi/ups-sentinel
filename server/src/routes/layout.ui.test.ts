import { describe, it, expect } from 'vitest';
import { createRawSnippet } from 'svelte';
import { render, screen, waitFor } from '@testing-library/svelte';
import Layout from './+layout.svelte';

describe('+layout.svelte', () => {
	it('renders children and selectable in-flow footer with formatted local build stamp', async () => {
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
		const footer = container.querySelector('footer.app-footer');
		expect(footer).not.toBeNull();
		const stamp = footer!.querySelector('[title="Built 2026-01-01T00:00:00.000Z"]');
		expect(stamp).not.toBeNull();
		await waitFor(() => {
			expect(stamp).toHaveTextContent(`Build ${expectedLocal}`);
		});
	});
});
