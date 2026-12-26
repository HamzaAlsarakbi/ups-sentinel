export interface AppLogoConcept {
	id: string;
	name: string;
	tagline: string;
	svg: string;
}

export interface UiIconDef {
	id: string;
	name: string;
	category: 'Power' | 'Controls' | 'Fleet' | 'System';
	anim: string;
	svg: string;
}

export const APP_LOGOS: AppLogoConcept[] = [
	{
		id: 'oscilloscope-shield',
		name: 'Oscilloscope Shield',
		tagline: 'Single-cycle pure sine trace on a calibrated axis with a glowing phosphor beam tip.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<rect x="6" y="7" width="24" height="22" rx="4.5" fill="#0d141f" stroke="#202e41" stroke-width="1.15"/>
			<line x1="8" y1="18" x2="28" y2="18" stroke="#1e2d40" stroke-width="1" stroke-dasharray="2 2"/>
			<path d="M9 18C12 9.5 15 9.5 18 18C21 26.5 24 26.5 27 18" stroke="#10e89b" stroke-width="2.2" stroke-linecap="round"/>
			<circle cx="27" cy="18" r="3.4" fill="#10e89b" fill-opacity="0.24"/>
			<circle cx="27" cy="18" r="1.65" fill="#eafff7"/>
		</svg>`
	},
	{
		id: 'sentinel-arc',
		name: 'Sentinel Arc',
		tagline: 'Concentric charge ring embracing a crisp high-voltage transfer core.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<circle cx="18" cy="18" r="10.8" stroke="#1f2c3d" stroke-width="2.4"/>
			<path d="M18 7.2a10.8 10.8 0 1 1-9.35 5.4" stroke="#10e89b" stroke-width="2.4" stroke-linecap="round"/>
			<path d="M19.2 12L14 19h3.9l-1.1 5L22 17h-3.9l1.1-5Z" fill="#10e89b"/>
		</svg>`
	},
	{
		id: 'dual-bus-relay',
		name: 'Dual-Bus Relay',
		tagline: 'Mains and battery rails converging cleanly through a single transfer node.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<path d="M8.5 12.5h5.2L18 18h9.5" stroke="#10e89b" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
			<path d="M8.5 23.5h5.2l2.3-2.9" stroke="#f5a524" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.88"/>
			<circle cx="8.5" cy="12.5" r="2" fill="#10e89b"/>
			<circle cx="8.5" cy="23.5" r="2" fill="#f5a524"/>
			<circle cx="27.5" cy="18" r="2.4" fill="#10e89b"/>
		</svg>`
	},
	{
		id: 'pfc-sine-crest',
		name: 'PFC Sine Crest',
		tagline: 'Interlocking twin sine waves balanced around a zero-crossing phase node.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<path d="M7.5 20.5c2.4-7.2 6.8-10 10.5-2.5s8.1 4.7 10.5-2.5" stroke="#10e89b" stroke-width="2.4" stroke-linecap="round"/>
			<path d="M7.5 15.5c2.4 7.2 6.8 10 10.5 2.5s8.1-4.7 10.5 2.5" stroke="#38bdf8" stroke-width="1.7" stroke-linecap="round" stroke-opacity="0.65"/>
			<circle cx="18" cy="18" r="2.2" fill="#f1f5f9"/>
		</svg>`
	},
	{
		id: 'rack-1u',
		name: '1U Rack Faceplate',
		tagline: 'Minimalist 1U rack chassis with illuminated 4-cell charge bargraph.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<rect x="6" y="11" width="24" height="14" rx="3" fill="#101824" stroke="#38bdf8" stroke-opacity="0.48" stroke-width="1.3"/>
			<rect x="9.5" y="15" width="3" height="6" rx="1" fill="#10e89b"/>
			<rect x="14" y="15" width="3" height="6" rx="1" fill="#10e89b"/>
			<rect x="18.5" y="15" width="3" height="6" rx="1" fill="#10e89b"/>
			<rect x="23" y="15" width="3" height="6" rx="1" fill="#10e89b" fill-opacity="0.28"/>
			<circle cx="8" cy="8.2" r="1.1" fill="#526075"/>
			<circle cx="28" cy="8.2" r="1.1" fill="#526075"/>
			<circle cx="8" cy="27.8" r="1.1" fill="#526075"/>
			<circle cx="28" cy="27.8" r="1.1" fill="#526075"/>
		</svg>`
	},
	{
		id: 'capacitor-core',
		name: 'Capacitor Core',
		tagline: 'Solid battery cell geometry cradling a sharp negative-space bolt.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<rect x="14" y="6.5" width="8" height="2.6" rx="1" fill="#10e89b"/>
			<rect x="10" y="10" width="16" height="19.5" rx="3.5" stroke="#10e89b" stroke-width="2"/>
			<path d="M19.2 13.8L14.5 20h3.6l-1.1 5.5 4.8-6.3h-3.6l1-5.4Z" fill="#10e89b"/>
		</svg>`
	},
	{
		id: 'hex-breaker',
		name: 'Hex Breaker',
		tagline: 'Armored hexagonal circuit housing with a live power switch glyph.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<path d="M18 3.2L30.8 10.6V25.4L18 32.8L5.2 25.4V10.6L18 3.2Z" fill="#080c12" stroke="#10e89b" stroke-opacity="0.55" stroke-width="1.6"/>
			<path d="M18 8.2L26.5 13.1V22.9L18 27.8L9.5 22.9V13.1L18 8.2Z" fill="#0f1722" stroke="#10e89b" stroke-opacity="0.25" stroke-width="1.1"/>
			<path d="M18 12.2v5.4M14 15.2a5.5 5.5 0 1 0 8 0" stroke="#10e89b" stroke-width="2.2" stroke-linecap="round"/>
		</svg>`
	},
	{
		id: 'heartbeat-monolith',
		name: 'Sentinel Monolith',
		tagline: 'Split vertical power bus with a zero-latency transfer horizon.',
		svg: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" class="logo-svg">
			<rect x="2" y="2" width="32" height="32" rx="9" fill="#080c12" stroke="#283447" stroke-width="1.5"/>
			<path d="M11 8h6.5v8.5H11V8Z" fill="#10e89b"/>
			<path d="M18.5 19.5H25V28h-6.5v-8.5Z" fill="#10e89b"/>
			<path d="M18.5 8H25v8.5h-6.5V8Z" fill="#38bdf8" fill-opacity="0.28"/>
			<path d="M11 19.5h6.5V28H11v-8.5Z" fill="#38bdf8" fill-opacity="0.28"/>
			<path d="M8 18h20" stroke="#f1f5f9" stroke-width="1.6" stroke-linecap="round"/>
		</svg>`
	}
];

export const UI_ICONS: UiIconDef[] = [
	{
		id: 'grid-mains',
		name: 'AC Mains Grid',
		category: 'Power',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2.5v4M13 2.5v4M5 6.5h10v3a5 5 0 0 1-10 0v-3Z"/><path d="M10 14.5v3"/></svg>`
	},
	{
		id: 'sine-wave',
		name: 'Pure Sine Wave',
		category: 'Power',
		anim: 'anim-wave',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 10c1.8 0 2.5-5.5 4.2-5.5S8.6 15.5 10.4 15.5s2.5-11 4.2-11S16.5 10 18 10"/></svg>`
	},
	{
		id: 'battery-charge',
		name: 'Battery Charging',
		category: 'Power',
		anim: 'anim-charge',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="13.5" height="9" rx="2"/><path d="M17.5 8.5v3"/><path class="bolt-part" d="M9.8 7.5L7.6 10.2h2.2l-.7 2.3 2.3-2.7H9.2l.6-2.3Z" fill="currentColor" stroke="none"/></svg>`
	},
	{
		id: 'battery-drain',
		name: 'Battery Discharging',
		category: 'Power',
		anim: 'anim-drain',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="13.5" height="9" rx="2"/><path d="M17.5 8.5v3"/><rect x="4.8" y="7.8" width="2.5" height="4.4" rx="0.6" fill="currentColor" stroke="none"/><rect class="drain-cell" x="8.3" y="7.8" width="2.5" height="4.4" rx="0.6" fill="currentColor" stroke="none"/></svg>`
	},
	{
		id: 'voltage-bus',
		name: 'Voltage Bus',
		category: 'Power',
		anim: 'anim-spark',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 2.2L4.8 11h5l-1 6.8L15.2 9h-5l.8-6.8Z"/></svg>`
	},
	{
		id: 'load-gauge',
		name: 'Real Power Load',
		category: 'Power',
		anim: 'anim-needle',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 14.5a7.5 7.5 0 1 1 13 0"/><path class="needle" d="M10 12.5l3.5-4"/><circle cx="10" cy="12.5" r="1.4" fill="currentColor" stroke="none"/></svg>`
	},
	{
		id: 'runtime-clock',
		name: 'Runtime Remaining',
		category: 'Power',
		anim: 'anim-spin-tick',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10.5" r="7"/><path d="M8 2h4"/><path class="clock-hand" d="M10 10.5V6.5M10 10.5l2.8 1.6"/></svg>`
	},
	{
		id: 'breaker-off',
		name: 'Master Breaker Cut',
		category: 'Controls',
		anim: 'anim-shake',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.8v6.2"/><path d="M5.4 5.5a6.8 6.8 0 1 0 9.2 0"/><path d="M3.5 16.5L16.5 3.5" stroke-opacity="0.7"/></svg>`
	},
	{
		id: 'breaker-on',
		name: 'Restore Load',
		category: 'Controls',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.8v6.2"/><path d="M5.4 5.5a6.8 6.8 0 1 0 9.2 0"/></svg>`
	},
	{
		id: 'beeper-on',
		name: 'Beeper Active',
		category: 'Controls',
		anim: 'anim-wave',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 4.2L6.2 7.5H3.2v5h3l4.3 3.3V4.2Z"/><path class="sound-arc" d="M13.5 7.5a3.5 3.5 0 0 1 0 5"/><path class="sound-arc-2" d="M15.8 5.4a6.5 6.5 0 0 1 0 9.2"/></svg>`
	},
	{
		id: 'beeper-mute',
		name: 'Mute Beeper',
		category: 'Controls',
		anim: 'anim-shake',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 4.2L6.2 7.5H3.2v5h3l4.3 3.3V4.2Z"/><path d="M13.2 7.5l4.2 5M17.4 7.5l-4.2 5"/></svg>`
	},
	{
		id: 'self-test',
		name: 'Battery Self-Test',
		category: 'Controls',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.5" width="14" height="13" rx="2.5"/><path d="M5.5 10.5h2.2l1.4-3.2 2 6.2 1.5-3h1.9"/></svg>`
	},
	{
		id: 'ping-radar',
		name: 'Ping Reachability',
		category: 'Fleet',
		anim: 'anim-radar',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="2"/><path class="radar-r1" d="M6.4 6.4a5.1 5.1 0 0 0 0 7.2M13.6 6.4a5.1 5.1 0 0 1 0 7.2"/><path class="radar-r2" d="M3.8 3.8a8.8 8.8 0 0 0 0 12.4M16.2 3.8a8.8 8.8 0 0 1 0 12.4"/></svg>`
	},
	{
		id: 'wake-wol',
		name: 'Wake-on-LAN',
		category: 'Fleet',
		anim: 'anim-spark',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v5"/><path d="M6.2 4.8a6 6 0 1 0 7.6 0"/><path d="M10 15.5l2.2-2.2M10 15.5l-2.2-2.2"/></svg>`
	},
	{
		id: 'client-shutdown',
		name: 'Graceful Shutdown',
		category: 'Fleet',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.5" width="14" height="9.5" rx="2"/><path d="M7.5 16.5h5M10 13v3.5"/><path d="M10 6v3.5"/></svg>`
	},
	{
		id: 'shutdown-rail',
		name: 'Shutdown Rail Order',
		category: 'Fleet',
		anim: 'anim-rail',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="4.5" cy="10" r="2"/><circle cx="10" cy="10" r="2"/><circle cx="15.5" cy="10" r="2"/><path d="M6.5 10h1.5M12 10h1.5"/></svg>`
	},
	{
		id: 'agent-heartbeat',
		name: 'Agent Heartbeat',
		category: 'Fleet',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 10.5h3.2l1.8-4.5 2.8 8.5 2-4h5.2"/></svg>`
	},
	{
		id: 'server-node',
		name: 'Server Node',
		category: 'Fleet',
		anim: 'anim-float',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.5" width="14" height="5.5" rx="1.5"/><rect x="3" y="11" width="14" height="5.5" rx="1.5"/><circle cx="6" cy="6.25" r="0.8" fill="currentColor" stroke="none"/><circle cx="6" cy="13.75" r="0.8" fill="currentColor" stroke="none"/></svg>`
	},
	{
		id: 'passkey',
		name: 'Hardware Passkey',
		category: 'System',
		anim: 'anim-spark',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="8.5" r="3.5"/><path d="M10.4 10.8L17 17.2M14.2 14.5l2-2M12.2 12.5l1.6-1.6"/><circle cx="7.5" cy="8.5" r="1" fill="currentColor" stroke="none"/></svg>`
	},
	{
		id: 'eye-show',
		name: 'Reveal Secret',
		category: 'System',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 10s2.8-5 7.8-5 7.8 5 7.8 5-2.8 5-7.8 5-7.8-5-7.8-5Z"/><circle cx="10" cy="10" r="2.2"/></svg>`
	},
	{
		id: 'eye-hide',
		name: 'Hide Secret',
		category: 'System',
		anim: 'anim-shake',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l14 14"/><path d="M8.5 5.2A8 8 0 0 1 10 5c5 0 7.8 5 7.8 5a13 13 0 0 1-2.5 3.1M6.3 6.3A13.3 13.3 0 0 0 2.2 10s2.8 5 7.8 5c1.3 0 2.5-.3 3.6-.8"/></svg>`
	},
	{
		id: 'policy-shield',
		name: 'Auto-Shutdown Policy',
		category: 'System',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 2.5L16.5 5v4.8c0 4-2.7 6.8-6.5 7.9-3.8-1.1-6.5-3.9-6.5-7.9V5L10 2.5Z"/><path d="M7.5 10.2l1.8 1.8 3.4-3.6"/></svg>`
	},
	{
		id: 'terminal-log',
		name: 'Activity Log',
		category: 'System',
		anim: 'anim-pulse',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="3.5" width="14.4" height="13" rx="2"/><path d="M6.2 8l2.5 2-2.5 2M10.5 12h3.3"/></svg>`
	},
	{
		id: 'warning-fault',
		name: 'Alert / Fault',
		category: 'System',
		anim: 'anim-shake',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.2L17.8 16.6H2.2L10 3.2Z"/><path d="M10 8.2v3.6M10 14.3h.01"/></svg>`
	},
	{
		id: 'copy-clip',
		name: 'Copy to Clipboard',
		category: 'System',
		anim: 'anim-float',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="9.5" height="9.5" rx="2"/><path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v6.5A1.5 1.5 0 0 0 5 13h2"/></svg>`
	},
	{
		id: 'edit-sliders',
		name: 'Edit / Configure',
		category: 'System',
		anim: 'anim-float',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6h13M3.5 14h13"/><circle cx="7.5" cy="6" r="2" fill="#080c12"/><circle cx="13" cy="14" r="2" fill="#080c12"/></svg>`
	},
	{
		id: 'trash-delete',
		name: 'Delete Machine',
		category: 'System',
		anim: 'anim-shake',
		svg: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.5h13M7.5 5.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M5.5 5.5l.8 10.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.5"/></svg>`
	}
];

const LOGO_STORAGE_KEY = 'ups-sentinel-logo';

export function getLogoById(id: string | null | undefined): AppLogoConcept {
	return APP_LOGOS.find((l) => l.id === id) ?? APP_LOGOS[0];
}

export function getStoredLogo(): AppLogoConcept {
	if (typeof window === 'undefined') return APP_LOGOS[0];
	try {
		return getLogoById(window.localStorage.getItem(LOGO_STORAGE_KEY));
	} catch {
		return APP_LOGOS[0];
	}
}

export function saveStoredLogo(id: string): AppLogoConcept {
	const logo = getLogoById(id);
	if (typeof window !== 'undefined') {
		try {
			window.localStorage.setItem(LOGO_STORAGE_KEY, logo.id);
		} catch {
			// Ignore storage errors in private browsing
		}
		applyLogoFavicon(logo);
	}
	return logo;
}

export function applyLogoFavicon(logo: AppLogoConcept): void {
	if (typeof document === 'undefined') return;
	const href = `data:image/svg+xml,${encodeURIComponent(logo.svg)}`;
	let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
	if (!link) {
		link = document.createElement('link');
		link.rel = 'icon';
		document.head.appendChild(link);
	}
	link.href = href;
}
