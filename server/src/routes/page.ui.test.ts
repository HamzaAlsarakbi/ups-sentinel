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
		model: 'CP1500PFCLCDa',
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
			agentVersion: '0.4.2',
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
			shutdownSelf: false,
			push: {
				enabled: true,
				events: {
					onBattery: true,
					lowBattery: true,
					powerRestored: true,
					replaceBattery: true,
					upsUnreachable: true,
					shutdownTriggered: true
				}
			}
		},
		policy: {
			onBatterySince: null,
			triggered: false,
			nextActionAt: null,
			message: 'On line power'
		},
		push: {
			configured: true,
			vapidPublicKey: 'VAPID_PUB_KEY',
			error: null,
			subscriptions: []
		},
		notifications: {
			discord: {
				enabled: true,
				hasWebhookUrl: true,
				source: 'stored',
				status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
			},
			telegram: {
				enabled: false,
				hasBotToken: false,
				tokenSource: 'none',
				chatId: '',
				chatIdSource: 'none',
				status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
			},
			events: {
				powerLoss: true,
				lowBattery: true,
				faults: true,
				shutdowns: true,
				powerRestored: true
			},
			credentialsUnreadable: false
		},
		log: [],
		...over
	};
}

function jsonResp(body: unknown, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function mockFetch(state: SentinelState) {
	const fn = vi.fn(async (input: RequestInfo | URL) => {
		const url = String(input);
		if (url === '/api/state') return jsonResp(state);
		return jsonResp({ ok: true });
	});
	vi.stubGlobal('fetch', fn);
	return fn;
}

beforeEach(() => {
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('Dashboard (+page.svelte)', () => {
	it('renders telemetry hero, live SSE updates, outage countdown, and NUT unreachable glitch state', async () => {
		const state = mkState({
			clients: [mkClient()],
			log: [{ ts: Date.UTC(2026, 0, 1, 10, 0, 0), level: 'info', msg: 'Poller ready' }]
		});
		mockFetch(state);

		const { container } = render(DashboardPage, {
			props: { data: { authEnabled: true, authed: true } }
		});

		await waitFor(() => expect(screen.getByText('On line')).toBeInTheDocument());
		expect(screen.getByText('Poller ready')).toBeInTheDocument();
		expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument();

		const es = FakeEventSource.instances[0];
		expect(es.url).toBe('/api/stream');

		// Outage (OB) with live countdown
		es.emitState(
			mkState({
				ups: mkUps({ online: false, onBattery: true, charge: 80 }),
				policy: {
					onBatterySince: Date.now() - 10_000,
					triggered: false,
					nextActionAt: Date.now() + 95_000,
					message: 'On battery grace period'
				}
			})
		);
		await waitFor(() => expect(screen.getByText('On battery')).toBeInTheDocument());
		expect(screen.getByText(/Shutdown in/)).toBeInTheDocument();

		// NUT unreachable -> fault glitch state + error strip
		es.emitState(
			mkState({
				ups: mkUps({ reachable: false, error: 'ECONNREFUSED' })
			})
		);
		await waitFor(() => expect(screen.getByText('NUT unreachable')).toBeInTheDocument());
		expect(container.querySelector('.instrument-hero.state-fault.stale')).not.toBeNull();
		expect(screen.getByText('ECONNREFUSED')).toBeInTheDocument();
	});

	it('hides Log out when authEnabled is false and filters driver.* RW variables', async () => {
		mockFetch(mkState());
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByText('On line')).toBeInTheDocument());
		expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
		expect(screen.queryByText('driver.parameter.pollfreq')).not.toBeInTheDocument();
		expect(screen.getByText('battery.charge.low')).toBeInTheDocument();
	});

	it('opens styled ConfirmDialog for Load off instead of window.confirm and dispatches command', async () => {
		const fetchMock = mockFetch(mkState());
		const confirmSpy = vi.fn();
		vi.stubGlobal('confirm', confirmSpy);
		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() => expect(screen.getByText('Cut load power')).toBeInTheDocument());
		await fireEvent.click(screen.getByRole('button', { name: 'Cut load power' }));

		expect(confirmSpy).not.toHaveBeenCalled();
		const dialog = screen.getByRole('dialog');
		expect(within(dialog).getByText('Cut UPS load power?')).toBeInTheDocument();
		expect(within(dialog).getByText(/Single load bank warning/)).toBeInTheDocument();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cut power now' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/ups/control',
				expect.objectContaining({
					method: 'POST',
					body: JSON.stringify({ command: 'load.off' })
				})
			)
		);
	});

	it('validates Add machine inline without window.alert and disables Ping when client has no IP', async () => {
		const noIpClient = mkClient({ id: 'c-noip', name: 'wol-box', ip: '' });
		const fetchMock = mockFetch(mkState({ clients: [noIpClient] }));
		const alertSpy = vi.fn();
		vi.stubGlobal('alert', alertSpy);

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		await waitFor(() => expect(screen.getAllByText('wol-box').length).toBeGreaterThan(0));

		// Ping button disabled when IP is empty
		const table = document.querySelector('table.fleet-table') as HTMLElement;
		expect(within(table).getByRole('button', { name: 'Ping' })).toBeDisabled();

		// Open Add machine modal and submit empty -> inline validation errors, no alert()
		await fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
		const dialog = screen.getByRole('dialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save machine' }));

		expect(alertSpy).not.toHaveBeenCalled();
		expect(within(dialog).getByText('Name is required.')).toBeInTheDocument();
		expect(within(dialog).getByText('MAC address is required.')).toBeInTheDocument();

		await fireEvent.input(within(dialog).getByLabelText('Name'), { target: { value: 'nas-01' } });
		await fireEvent.input(within(dialog).getByLabelText(/MAC address/), {
			target: { value: '11:22:33:44:55:66' }
		});
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save machine' }));

		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/clients',
				expect.objectContaining({ method: 'POST' })
			)
		);
	});

	it('shows server save errors inline inside ClientDialog instead of hiding them behind the modal backdrop', async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			if (String(input) === '/api/state') return jsonResp(mkState());
			if (String(input) === '/api/clients' && init?.method === 'POST') {
				return jsonResp({ error: 'invalid MAC address: not-a-mac' }, 400);
			}
			return jsonResp({ ok: true });
		});
		vi.stubGlobal('fetch', fetchMock);

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		await waitFor(() => expect(screen.getByText('On line')).toBeInTheDocument());

		await fireEvent.click(screen.getByRole('button', { name: 'Add machine' }));
		const dialog = screen.getByRole('dialog');
		await fireEvent.input(within(dialog).getByLabelText('Name'), { target: { value: 'nas-01' } });
		await fireEvent.input(within(dialog).getByLabelText(/MAC address/), {
			target: { value: 'not-a-mac' }
		});
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save machine' }));

		await waitFor(() =>
			expect(within(dialog).getByRole('alert')).toHaveTextContent('invalid MAC address: not-a-mac')
		);
		expect(dialog).toHaveAttribute('open');
	});

	it('shows non-blocking error toast on API failure instead of window.alert', async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			if (String(input) === '/api/state') return jsonResp(mkState());
			return jsonResp({ message: 'ERR ACCESS-DENIED' }, 502);
		});
		vi.stubGlobal('fetch', fetchMock);
		const alertSpy = vi.fn();
		vi.stubGlobal('alert', alertSpy);

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });
		await waitFor(() => expect(screen.getByText('On line')).toBeInTheDocument());

		const muteBtns = screen.getAllByRole('button', { name: 'Mute' });
		await fireEvent.click(muteBtns[0]);

		await waitFor(() => expect(screen.getByText('ERR ACCESS-DENIED')).toBeInTheDocument());
		expect(alertSpy).not.toHaveBeenCalled();
	});

	it('renders Alert notifications card, sends test alert, clears draft on save, and shows unreadable warning', async () => {
		const updatedState = mkState();
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = String(input);
			if (url === '/api/state') {
				return jsonResp(
					mkState({
						notifications: {
							...updatedState.notifications,
							credentialsUnreadable: true
						}
					})
				);
			}
			if (url === '/api/notifications/test' && init?.method === 'POST') {
				return jsonResp({
					ok: true,
					results: { discord: { ok: true, status: 204, latencyMs: 132, error: null } }
				});
			}
			if (url === '/api/notifications' && init?.method === 'PATCH') {
				return jsonResp(updatedState.notifications);
			}
			return jsonResp({ ok: true });
		});
		vi.stubGlobal('fetch', fetchMock);

		render(DashboardPage, { props: { data: { authEnabled: false, authed: true } } });

		await waitFor(() =>
			expect(screen.getByText('Saved credentials could not be decrypted')).toBeInTheDocument()
		);
		expect(screen.getByText('Alert notifications')).toBeInTheDocument();

		// Send Discord test alert
		const testBtns = screen.getAllByRole('button', { name: 'Send test' });
		expect(testBtns[0]).not.toBeDisabled();
		expect(testBtns[1]).toBeDisabled(); // Telegram not configured

		await fireEvent.click(testBtns[0]);
		await waitFor(() => expect(screen.getByText(/Test delivered/)).toBeInTheDocument());

		// Toggle an alert event -> PATCH /api/notifications
		await fireEvent.click(screen.getByLabelText(/Power loss/));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/notifications',
				expect.objectContaining({
					method: 'PATCH',
					body: JSON.stringify({ events: { powerLoss: false } })
				})
			)
		);
	});
});
