import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, screen, waitFor, within } from '@testing-library/svelte';
import type { PublicClient, ClientStatus, SentinelState, UpsSnapshot } from '$lib/types';
import DashboardPage from './+page.svelte';

class FakeEventSource {
	static instances: FakeEventSource[] = [];
	url: string;
	onopen: ((e: Event) => void) | null = null;
	onerror: ((e: Event) => void) | null = null;
	close = vi.fn();
	private listeners = new Map<string, Array<(e: Event) => void>>();

	constructor(url: string) {
		this.url = url;
		FakeEventSource.instances.push(this);
	}

	addEventListener(type: string, cb: (e: Event) => void) {
		const list = this.listeners.get(type) ?? [];
		list.push(cb);
		this.listeners.set(type, list);
	}

	emitState(state: SentinelState) {
		const ev = { data: JSON.stringify(state) } as unknown as MessageEvent;
		for (const cb of this.listeners.get('state') ?? []) cb(ev);
	}
}

function mkUps(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: ['OL'],
		online: true,
		onBattery: false,
		lowBattery: false,
		charge: 95,
		runtime: 1800,
		load: 30,
		realpowerNominal: 1000,
		inputVoltage: 120.5,
		outputVoltage: 120.1,
		batteryVoltage: 27.2,
		beeper: 'enabled',
		testResult: 'Done and passed',
		model: 'CP1500',
		mfr: 'CyberPower',
		serial: 'S1',
		vars: { 'battery.charge.low': '15' },
		updatedAt: Date.UTC(2026, 0, 1, 10, 0, 0),
		...over
	};
}

function mkClient(
	over: Partial<PublicClient> = {},
	statusOver: Partial<ClientStatus> = {}
): PublicClient & { status: ClientStatus } {
	const id = over.id ?? 'client-1';
	return {
		id,
		name: 'workstation',
		mac: 'aa:bb:cc:dd:ee:ff',
		ip: '192.168.1.50',
		agentPort: 8765,
		hasAgentToken: true,
		broadcastAddr: '255.255.255.255',
		wolPort: 9,
		shutdownOrder: 10,
		shutdownDelaySec: 5,
		enabled: true,
		os: 'linux',
		notes: '',
		...over,
		status: {
			id,
			health: 'online',
			lastHeartbeat: Date.UTC(2026, 0, 1, 10, 0, 0),
			agentVersion: '0.1.0',
			reachable: true,
			lastShutdownAt: null,
			lastWakeAt: null,
			...statusOver
		}
	};
}

function mkState(over: Partial<SentinelState> = {}): SentinelState {
	return {
		ups: mkUps(),
		capabilities: {
			commands: ['beeper.mute', 'test.battery.start.deep', 'load.off', 'load.on'],
			rw: [
				{ name: 'driver.parameter.pollfreq', value: '30', description: 'Internal driver setting' },
				{ name: 'battery.charge.low', value: '15', description: 'Low battery threshold' }
			]
		},
		clients: [],
		settings: {
			autoShutdownEnabled: true,
			onBatteryGraceSec: 120,
			triggerOnLowBattery: true,
			chargeThresholdPct: 20,
			runtimeThresholdSec: 300,
			shutdownSelf: false
		},
		policy: {
			onBatterySince: null,
			triggered: false,
			nextActionAt: null,
			message: 'On line power'
		},
		log: [],
		...over
	};
}

function jsonResponse(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

let loc: { href: string; pathname: string; search: string };
let confirmMock: ReturnType<typeof vi.fn>;
let alertMock: ReturnType<typeof vi.fn>;

function setupGlobals(initialState: SentinelState | null = mkState()) {
	FakeEventSource.instances = [];
	loc = { href: 'http://localhost/', pathname: '/', search: '' };
	confirmMock = vi.fn(() => true);
	alertMock = vi.fn();

	const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === 'string' ? input : input.toString();
		if (url === '/api/state' && (!init?.method || init.method === 'GET')) {
			return jsonResponse(initialState ?? mkState());
		}
		return jsonResponse({ ok: true });
	});

	vi.stubGlobal('EventSource', FakeEventSource);
	vi.stubGlobal('location', loc);
	vi.stubGlobal('confirm', confirmMock);
	vi.stubGlobal('alert', alertMock);
	vi.stubGlobal('fetch', fetchMock);
	return { fetchMock };
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('live feed and lifecycle', () => {
	it('fetches /api/state, opens /api/stream, tracks open/error/state events, and closes on unmount', async () => {
		const state = mkState();
		const { fetchMock } = setupGlobals(state);
		const { unmount } = render(DashboardPage, {
			props: { data: { authEnabled: false, authed: true } }
		});

		await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/state'));
		expect(FakeEventSource.instances).toHaveLength(1);
		const es = FakeEventSource.instances[0];
		expect(es.url).toBe('/api/stream');
		expect(screen.getByText('reconnecting')).toBeInTheDocument();

		es.onopen?.(new Event('open'));
		await waitFor(() => expect(screen.getByText('live')).toBeInTheDocument());

		es.onerror?.(new Event('error'));
		await waitFor(() => expect(screen.getByText('reconnecting')).toBeInTheDocument());

		es.emitState(mkState({ ups: mkUps({ onBattery: true, online: false }) }));
		await waitFor(() => {
			expect(screen.getByText('live')).toBeInTheDocument();
			expect(screen.getByText('ON BATTERY')).toBeInTheDocument();
		});

		unmount();
		expect(es.close).toHaveBeenCalledOnce();
	});
});

describe('UPS status', () => {
	it('displays ON LINE and estimated wattage, then updates across all status states', async () => {
		setupGlobals(mkState({ ups: mkUps({ load: 30, realpowerNominal: 1000 }) }));
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByText('ON LINE')).toBeInTheDocument());
		expect(screen.getByText('(~300W of 1000W)')).toBeInTheDocument();

		const es = FakeEventSource.instances[0];

		es.emitState(mkState({ ups: mkUps({ onBattery: true, online: false }) }));
		await waitFor(() => expect(screen.getByText('ON BATTERY')).toBeInTheDocument());

		es.emitState(mkState({ ups: mkUps({ onBattery: true, lowBattery: true, online: false }) }));
		await waitFor(() => expect(screen.getByText('LOW BATTERY')).toBeInTheDocument());

		es.emitState(
			mkState({
				ups: mkUps({ reachable: false, online: false, error: 'ECONNREFUSED' })
			})
		);
		await waitFor(() => {
			expect(screen.getByText('NUT UNREACHABLE')).toBeInTheDocument();
			expect(screen.getByText(/ECONNREFUSED/)).toBeInTheDocument();
		});

		es.emitState(
			mkState({
				ups: mkUps({ reachable: true, online: false, onBattery: false, lowBattery: false })
			})
		);
		await waitFor(() => expect(screen.getByText('UNKNOWN')).toBeInTheDocument());
	});
});

describe('auth', () => {
	it('renders Log out only when authEnabled is true and logs out to /login', async () => {
		const { fetchMock } = setupGlobals(mkState());
		const first = render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
		first.unmount();

		render(DashboardPage, { props: { data: { authEnabled: true, authed: true } } });
		const logoutBtn = screen.getByRole('button', { name: 'Log out' });
		await fireEvent.click(logoutBtn);

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/auth/logout',
				expect.objectContaining({ method: 'POST' })
			);
			expect(loc.href).toBe('/login');
		});
	});

	it('redirects to /login?redirect=... when /api/state returns 401', async () => {
		setupGlobals(mkState());
		loc.pathname = '/dashboard';
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401 })));

		render(DashboardPage, { props: { data: { authEnabled: true, authed: false } } });
		await waitFor(() => expect(loc.href).toBe('/login?redirect=%2Fdashboard'));
	});

	it('redirects to /login?redirect=... when api() receives 401', async () => {
		const { fetchMock } = setupGlobals(mkState());
		loc.pathname = '/clients';
		fetchMock.mockImplementation(async (input: string | URL | Request) => {
			if (input === '/api/state') return jsonResponse(mkState());
			return new Response('', { status: 401 });
		});

		render(DashboardPage, { props: { data: { authEnabled: true, authed: true } } });
		await waitFor(() => expect(screen.getByRole('button', { name: 'Mute' })).toBeEnabled());
		await fireEvent.click(screen.getByRole('button', { name: 'Mute' }));

		await waitFor(() => expect(loc.href).toBe('/login?redirect=%2Fclients'));
	});
});

describe('UPS controls', () => {
	it('shows Reading capabilities… when capabilities are null and hides Load section when unadvertised', async () => {
		setupGlobals(mkState({ capabilities: null }));
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByText('ON LINE')).toBeInTheDocument());
		expect(screen.getByText('Reading capabilities…')).toBeInTheDocument();

		const es = FakeEventSource.instances[0];
		es.emitState(mkState({ capabilities: { commands: ['beeper.mute'], rw: [] } }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Mute' })).toBeEnabled());
		expect(screen.getByRole('button', { name: 'Disable' })).toBeDisabled();
		expect(screen.queryByRole('button', { name: 'Load OFF' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Load ON' })).not.toBeInTheDocument();
	});

	it('sends commands, respects confirm() for Deep test and Load OFF, filters driver.* RW vars, and saves RW edits', async () => {
		const { fetchMock } = setupGlobals(mkState());
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByRole('button', { name: 'Mute' })).toBeEnabled());

		// Mute posts command
		await fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/ups/control',
				expect.objectContaining({
					method: 'POST',
					body: JSON.stringify({ command: 'beeper.mute' })
				})
			)
		);

		// Deep test cancelled -> no POST
		confirmMock.mockReturnValueOnce(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Deep test' }));
		expect(confirmMock).toHaveBeenCalledTimes(1);
		expect(fetchMock).not.toHaveBeenCalledWith(
			'/api/ups/control',
			expect.objectContaining({ body: JSON.stringify({ command: 'test.battery.start.deep' }) })
		);

		// Deep test accepted -> POST
		confirmMock.mockReturnValueOnce(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Deep test' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/ups/control',
				expect.objectContaining({ body: JSON.stringify({ command: 'test.battery.start.deep' }) })
			)
		);

		// Load OFF cancelled then accepted
		confirmMock.mockReturnValueOnce(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Load OFF' }));
		expect(fetchMock).not.toHaveBeenCalledWith(
			'/api/ups/control',
			expect.objectContaining({ body: JSON.stringify({ command: 'load.off' }) })
		);

		confirmMock.mockReturnValueOnce(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Load OFF' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/ups/control',
				expect.objectContaining({ body: JSON.stringify({ command: 'load.off' }) })
			)
		);

		// RW list excludes driver.*
		expect(screen.queryByText(/driver\.parameter\.pollfreq/)).not.toBeInTheDocument();
		const rwLabel = screen.getByText(/battery\.charge\.low/).closest('label')!;
		const rwInput = within(rwLabel).getByRole('textbox') as HTMLInputElement;
		const setBtn = within(rwLabel).getByText('Set') as HTMLButtonElement;

		// Unedited / empty edit sends no request
		const callsBeforeEmpty = fetchMock.mock.calls.length;
		await fireEvent.click(setBtn);
		expect(fetchMock.mock.calls.length).toBe(callsBeforeEmpty);

		await fireEvent.input(rwInput, { target: { value: '' } });
		await fireEvent.click(setBtn);
		expect(fetchMock.mock.calls.length).toBe(callsBeforeEmpty);

		// Non-empty edit POSTs { variable, value } and clears edit state
		await fireEvent.input(rwInput, { target: { value: '25' } });
		await fireEvent.click(setBtn);
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/ups/control',
				expect.objectContaining({
					method: 'POST',
					body: JSON.stringify({ variable: 'battery.charge.low', value: '25' })
				})
			)
		);
		await waitFor(() => expect(rwInput.value).toBe('15'));
	});
});

describe('policy settings', () => {
	it('sends PATCH /api/settings for toggles and numeric inputs and displays policy.message', async () => {
		const { fetchMock } = setupGlobals(
			mkState({
				policy: {
					onBatterySince: null,
					triggered: false,
					nextActionAt: null,
					message: 'Waiting for grace timer'
				}
			})
		);
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByText('Waiting for grace timer')).toBeInTheDocument());

		await fireEvent.click(screen.getByLabelText('Automatically shut down clients on battery'));
		await fireEvent.click(screen.getByLabelText('Trigger immediately on LOW BATTERY'));
		await fireEvent.click(
			screen.getByLabelText('Also shut down this host (needs SELF_SHUTDOWN_CMD)')
		);

		const graceInput = screen.getByLabelText('Grace period on battery (seconds)');
		await fireEvent.change(graceInput, { target: { value: '90' } });

		const chargeInput = screen.getByLabelText('Charge threshold % (0 = off)');
		await fireEvent.change(chargeInput, { target: { value: '35' } });

		const runtimeInput = screen.getByLabelText('Runtime threshold seconds (0 = off)');
		await fireEvent.change(runtimeInput, { target: { value: '240' } });

		const patches = fetchMock.mock.calls
			.filter(([u, init]) => u === '/api/settings' && init?.method === 'PATCH')
			.map(([, init]) => JSON.parse(String(init?.body)));

		expect(patches).toEqual([
			{ autoShutdownEnabled: false },
			{ triggerOnLowBattery: false },
			{ shutdownSelf: true },
			{ onBatteryGraceSec: 90 },
			{ chargeThresholdPct: 35 },
			{ runtimeThresholdSec: 240 }
		]);
	});
});

describe('clients table and actions', () => {
	it('shows empty state when no clients exist', async () => {
		setupGlobals(mkState({ clients: [] }));
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() =>
			expect(screen.getByText('No machines yet. Add one to manage its power.')).toBeInTheDocument()
		);
	});

	it('renders client rows and handles Ping, Wake, Shutdown, Delete, and error alerts', async () => {
		const c1 = mkClient(
			{
				id: 'c1',
				name: 'nas',
				enabled: false,
				notes: 'main storage',
				ip: '192.168.1.20',
				mac: '11:22:33:44:55:66',
				shutdownOrder: 5,
				shutdownDelaySec: 15
			},
			{ health: 'offline', agentVersion: '0.2.0' }
		);
		const { fetchMock } = setupGlobals(mkState({ clients: [c1] }));
		fetchMock.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
			if (input === '/api/state') return jsonResponse(mkState({ clients: [c1] }));
			if (input === '/api/clients/c1/ping' && init?.method === 'POST') {
				return jsonResponse({ ok: true, latencyMs: 14, version: '0.2.0' });
			}
			return jsonResponse({ ok: true });
		});

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		await waitFor(() => expect(screen.getByText('nas')).toBeInTheDocument());

		expect(screen.getByText('excluded')).toBeInTheDocument();
		expect(screen.getByText('main storage')).toBeInTheDocument();
		expect(screen.getByText('offline')).toBeInTheDocument();
		expect(screen.getByText(/192\.168\.1\.20/)).toBeInTheDocument();
		expect(screen.getByText(/11:22:33:44:55:66/)).toBeInTheDocument();
		expect(screen.getByText('/15s')).toBeInTheDocument();
		expect(screen.getByText(/agent 0\.2\.0/)).toBeInTheDocument();

		// Ping reachable + refresh /api/state
		const stateCallsBeforePing = fetchMock.mock.calls.filter(([u]) => u === '/api/state').length;
		await fireEvent.click(screen.getByRole('button', { name: 'Ping' }));
		await waitFor(() => {
			expect(screen.getByText(/reachable · 14ms · agent 0\.2\.0/)).toBeInTheDocument();
			expect(screen.getByRole('button', { name: 'Ping' })).toBeEnabled();
		});
		expect(fetchMock.mock.calls.filter(([u]) => u === '/api/state').length).toBeGreaterThan(
			stateCallsBeforePing
		);

		// Ping unreachable
		fetchMock.mockImplementationOnce(async () =>
			jsonResponse({ ok: false, error: 'ECONNREFUSED' })
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Ping' }));
		await waitFor(() => expect(screen.getByText(/unreachable · ECONNREFUSED/)).toBeInTheDocument());

		// Wake
		await fireEvent.click(screen.getByRole('button', { name: 'Wake' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients/c1/wake',
				expect.objectContaining({ method: 'POST' })
			)
		);

		// Shutdown respects confirm cancel and accept
		confirmMock.mockReturnValueOnce(false);
		await fireEvent.click(screen.getByRole('button', { name: 'Shutdown' }));
		expect(fetchMock).not.toHaveBeenCalledWith('/api/clients/c1/shutdown', expect.anything());

		confirmMock.mockReturnValueOnce(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Shutdown' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients/c1/shutdown',
				expect.objectContaining({ method: 'POST' })
			)
		);

		// Delete respects confirm cancel and accept + refreshes /api/state
		confirmMock.mockReturnValueOnce(false);
		await fireEvent.click(screen.getByRole('button', { name: '✕' }));
		expect(fetchMock).not.toHaveBeenCalledWith(
			'/api/clients/c1',
			expect.objectContaining({ method: 'DELETE' })
		);

		const stateCallsBeforeDel = fetchMock.mock.calls.filter(([u]) => u === '/api/state').length;
		confirmMock.mockReturnValueOnce(true);
		await fireEvent.click(screen.getByRole('button', { name: '✕' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients/c1',
				expect.objectContaining({ method: 'DELETE' })
			)
		);
		expect(fetchMock.mock.calls.filter(([u]) => u === '/api/state').length).toBeGreaterThan(
			stateCallsBeforeDel
		);

		// Non-2xx error calls alert(message) and resets busy
		fetchMock.mockImplementationOnce(async () =>
			jsonResponse({ message: 'agent unreachable' }, 502)
		);
		const wakeBtn = screen.getByRole('button', { name: 'Wake' });
		await fireEvent.click(wakeBtn);
		await waitFor(() => expect(alertMock).toHaveBeenCalledWith('agent unreachable'));
		expect(wakeBtn).toBeEnabled();
	});
});

describe('add/edit client dialog', () => {
	it('adds a new machine without showing Agent ID and sends agentToken on POST', async () => {
		const { fetchMock } = setupGlobals(mkState());
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await fireEvent.click(screen.getByRole('button', { name: '+ Add machine' }));
		const dialog = document.querySelector('dialog')!;
		expect(dialog.open).toBe(true);
		expect(within(dialog).queryByLabelText('Agent ID')).not.toBeInTheDocument();

		await fireEvent.input(within(dialog).getByPlaceholderText('workstation-1'), {
			target: { value: 'devbox' }
		});
		await fireEvent.input(within(dialog).getByPlaceholderText('192.168.1.50'), {
			target: { value: '192.168.1.77' }
		});
		await fireEvent.input(within(dialog).getByPlaceholderText('shared secret with the agent'), {
			target: { value: 'my-secret' }
		});

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients',
				expect.objectContaining({ method: 'POST' })
			)
		);
		const postCall = fetchMock.mock.calls.find(
			([u, init]) => u === '/api/clients' && init?.method === 'POST'
		)!;
		const payload = JSON.parse(String(postCall[1]?.body));
		expect(payload.name).toBe('devbox');
		expect(payload.ip).toBe('192.168.1.77');
		expect(payload.agentToken).toBe('my-secret');
		expect(dialog.open).toBe(false);
	});

	it('edits a machine, masks/toggles/copies Agent ID with timer reset, omits blank token, sends rotated token, and cancels cleanly', async () => {
		const c = mkClient({ id: 'agent-uuid-99', name: 'box' });
		const { fetchMock } = setupGlobals(mkState({ clients: [c] }));

		Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument());

		// Open Edit modal
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		const dialog = document.querySelector('dialog')!;
		expect(dialog.open).toBe(true);

		const idInput = within(dialog).getByLabelText('Agent ID') as HTMLInputElement;
		expect(idInput).toHaveAttribute('type', 'password');
		expect(idInput.value).toBe('agent-uuid-99');

		// Show / Hide toggle
		await fireEvent.click(within(dialog).getByText('Show'));
		expect(idInput).toHaveAttribute('type', 'text');
		await fireEvent.click(within(dialog).getByText('Hide'));
		expect(idInput).toHaveAttribute('type', 'password');

		// Copy Agent ID -> "Copied ✓" -> resets after 1500ms
		vi.useFakeTimers();
		await fireEvent.click(within(dialog).getByText('Copy'));
		await vi.advanceTimersByTimeAsync(0);
		expect(writeText).toHaveBeenCalledWith('agent-uuid-99');
		expect(within(dialog).getByText('Copied ✓')).toBeInTheDocument();

		await vi.advanceTimersByTimeAsync(1500);
		expect(within(dialog).getByText('Copy')).toBeInTheDocument();
		vi.useRealTimers();

		// Save with blank token -> omits agentToken
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients/agent-uuid-99',
				expect.objectContaining({ method: 'PATCH' })
			)
		);
		const firstPatch = fetchMock.mock.calls.find(
			([u, init]) => u === '/api/clients/agent-uuid-99' && init?.method === 'PATCH'
		)!;
		expect('agentToken' in JSON.parse(String(firstPatch[1]?.body))).toBe(false);

		// Reopen, enter rotated token -> sends agentToken
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await fireEvent.input(
			within(dialog).getByPlaceholderText('Leave blank to keep existing token'),
			{
				target: { value: 'rotated-tok' }
			}
		);
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
		await waitFor(() => {
			const patches = fetchMock.mock.calls.filter(
				([u, init]) => u === '/api/clients/agent-uuid-99' && init?.method === 'PATCH'
			);
			expect(patches).toHaveLength(2);
			expect(JSON.parse(String(patches[1][1]?.body)).agentToken).toBe('rotated-tok');
		});

		// Cancel closes modal
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		expect(dialog.open).toBe(true);
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		expect(dialog.open).toBe(false);
	});
});

describe('activity log', () => {
	it('shows empty state and renders entries in reverse chronological order with level classes', async () => {
		setupGlobals(mkState({ log: [] }));
		const { container } = render(DashboardPage, {
			props: { data: { authEnabled: false, authed: true } }
		});

		await waitFor(() => expect(screen.getByText('ON LINE')).toBeInTheDocument());
		expect(screen.getByText('No activity yet.')).toBeInTheDocument();

		const es = FakeEventSource.instances[0];
		es.emitState(
			mkState({
				log: [
					{ ts: Date.UTC(2026, 0, 1, 10, 0, 1), level: 'info', msg: 'First event' },
					{ ts: Date.UTC(2026, 0, 1, 10, 0, 2), level: 'warn', msg: 'Second warning' },
					{ ts: Date.UTC(2026, 0, 1, 10, 0, 3), level: 'error', msg: 'Third error' }
				]
			})
		);

		await waitFor(() => {
			const lines = [...container.querySelectorAll('.log .line')];
			expect(lines).toHaveLength(3);
			expect(lines[0]).toHaveClass('error');
			expect(lines[0]).toHaveTextContent(/Third error/);
			expect(lines[1]).toHaveClass('warn');
			expect(lines[1]).toHaveTextContent(/Second warning/);
			expect(lines[2]).toHaveClass('info');
			expect(lines[2]).toHaveTextContent(/First event/);
		});
	});
});
