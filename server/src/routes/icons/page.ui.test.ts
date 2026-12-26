import { describe, it, expect, beforeEach } from 'vitest';
import { render, fireEvent, screen, within } from '@testing-library/svelte';
import { APP_LOGOS, UI_ICONS } from '$lib/ui/icons';
import IconsPage from './+page.svelte';

beforeEach(() => {
	window.localStorage.clear();
	document.head.innerHTML = '';
});

describe('icons/+page.svelte', () => {
	it('renders all app logo concepts and UI icons, switches active logo, filters categories, and toggles motion', async () => {
		const { container } = render(IconsPage);

		const logoCards = container.querySelectorAll('.logo-card');
		expect(logoCards).toHaveLength(APP_LOGOS.length);
		expect(container.querySelectorAll('.ui-icon-tile')).toHaveLength(UI_ICONS.length);

		// Switch active logo to #2 (Sentinel Arc)
		const secondCard = logoCards[1] as HTMLElement;
		await fireEvent.click(within(secondCard).getByRole('button', { name: 'Use as app icon' }));
		expect(within(secondCard).getByRole('button', { name: 'Active app icon' })).toBeInTheDocument();
		expect(window.localStorage.getItem('ups-sentinel-logo')).toBe('sentinel-arc');
		expect(screen.getByRole('status')).toHaveTextContent(
			'Active app mark switched to Sentinel Arc'
		);
		expect(document.querySelector('link[rel="icon"]')).not.toBeNull();

		// Filter UI icons by category
		const powerCount = UI_ICONS.filter((i) => i.category === 'Power').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Power' }));
		expect(container.querySelectorAll('.ui-icon-tile')).toHaveLength(powerCount);

		await fireEvent.click(screen.getByRole('button', { name: `All (${UI_ICONS.length})` }));
		expect(container.querySelectorAll('.ui-icon-tile')).toHaveLength(UI_ICONS.length);

		// Toggle continuous icon animations
		const iconGrid = container.querySelector('.ui-icon-grid')!;
		expect(iconGrid).not.toHaveClass('animate-all');
		await fireEvent.click(screen.getByRole('button', { name: 'Animate all icons' }));
		expect(iconGrid).toHaveClass('animate-all');
		await fireEvent.click(screen.getByRole('button', { name: 'Pause icon motion' }));
		expect(iconGrid).not.toHaveClass('animate-all');
	});
});
