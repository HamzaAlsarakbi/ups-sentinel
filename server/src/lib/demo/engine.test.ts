import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDemoEngine, DemoApiError, type DemoEngine } from './engine';
import type { PublicClient, SentinelState } from '$lib/types';

function makeClock(start = Date.UTC(2026, 0, 1, 12, 0, 0)) {
	vi.setSystemTime(start);
	return {
		now: () => Date.now(),
		advance: (ms: number) => {
			vi.advanceTimersByTime(ms);
		}
	};
}

let engine: DemoEngine;
let clock: ReturnType<typeof makeClock>;

beforeEach(() => {
	vi.useFakeTimers();
	clock = makeClock();
	engine = createDemoEngine({
		now: clock.now,
		random: () => 0.5,
		tickMs: 1000
	});
});

afterEach(() => {
	engine.stop();
	vi.useRealTimers();
});

describe('DemoEngine — initial state & dynamic load', () => {
	it('seeds CyberPower CP1500PFCLCDa and 4 RFC 5737 homelab clients with no plaintext tokens', () => {
		const state = engine.getState();

		expect(state.ups?.model).toBe('CP1500PFCLCDa');
		expect(state.ups?.mfr).toBe('CyberPower');
		expect(state.ups?.serial).toBe('DEMO-CP1500-001');
		expect(state.ups?.realpowerNominal).toBe(1000);
		expect(state.ups?.reachable).toBe(true);
		expect(state.ups?.online).toBe(true);
		expect(state.ups?.onBattery).toBe(false);
		expect(state.ups?.lowBattery).toBe(false);
		expect(state.ups?.charge).toBe(100);
		expect(state.ups?.status).toEqual(['OL']);

		expect(state.capabilities?.commands).toEqual(
			expect.arrayContaining([
				'beeper.disable',
				'beeper.enable',
				'beeper.mute',
				'load.off',
				'load.on',
				'test.battery.start.quick',
				'test.battery.start.deep',
				'test.battery.stop'
			])
		);
		expect(state.capabilities?.rw.map((v) => v.name)).toEqual(
			expect.arrayContaining([
				'battery.charge.low',
				'battery.runtime.low',
				'ups.delay.shutdown',
				'ups.delay.start'
			])
		);

		expect(state.clients).toHaveLength(4);
		const byName = Object.fromEntries(state.clients.map((c) => [c.name, c]));
		expect(byName['pve-node-01']).toMatchObject({
			ip: '192.0.2.10',
			mac: '02:00:5e:10:00:01',
			shutdownOrder: 10,
			shutdownDelaySec: 5,
			enabled: true,
			hasAgentToken: true
		});
		expect(byName['pve-node-01'].status.health).toBe('online');

		expect(byName['nas-storage']).toMatchObject({
			ip: '192.0.2.20',
			mac: '02:00:5e:10:00:02',
			shutdownOrder: 20,
			shutdownDelaySec: 8,
			enabled: true
		});
		expect(byName['rpi-dns']).toMatchObject({
			ip: '192.0.2.30',
			mac: '',
			shutdownOrder: 30,
			shutdownDelaySec: 3,
			enabled: true
		});
		expect(byName['workstation-gpu']).toMatchObject({
			ip: '192.0.2.40',
			mac: '02:00:5e:10:00:04',
			shutdownOrder: 50,
			shutdownDelaySec: 5,
			enabled: false
		});
		expect(byName['workstation-gpu'].status.health).toBe('offline');

		for (const c of state.clients) {
			expect('agentToken' in c).toBe(false);
		}

		expect(state.settings).toEqual({
			autoShutdownEnabled: true,
			onBatteryGraceSec: 15,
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
		});

		expect(state.push).toEqual({
			configured: false,
			vapidPublicKey: null,
			error: null,
			subscriptions: []
		});

		expect(state.notifications).toEqual({
			discord: {
				enabled: false,
				hasWebhookUrl: false,
				source: 'none',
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
		});
	});

	it('calculates load dynamically from online clients, drops to 0 on load.off, and restores on load.on', async () => {
		const initialLoad = engine.getState().ups?.load ?? 0;
		expect(initialLoad).toBeGreaterThan(6);

		await engine.request('/api/ups/control', 'POST', { command: 'load.off' });
		expect(engine.getState().ups?.load).toBe(0);
		expect(engine.getState().ups?.outputVoltage).toBe(0);
		expect(engine.getState().clients.every((c) => c.status.health === 'offline')).toBe(true);

		// Wake while load.off is active must not bring client online
		const ws = engine.getState().clients.find((c) => c.name === 'workstation-gpu')!;
		await engine.request(`/api/clients/${ws.id}/wake`, 'POST');
		clock.advance(3000);
		expect(engine.getState().clients.find((c) => c.id === ws.id)?.status.health).toBe('offline');

		await engine.request('/api/ups/control', 'POST', { command: 'load.on' });
		expect(engine.getState().ups?.outputVoltage).toBeGreaterThan(100);
		expect(engine.getState().ups?.load).toBe(6);

		// Waking workstation-gpu now boots it online and increases load
		await engine.request(`/api/clients/${ws.id}/wake`, 'POST');
		clock.advance(2500);
		expect(engine.getState().clients.find((c) => c.id === ws.id)?.status.health).toBe('online');
		expect(engine.getState().ups?.load).toBeGreaterThan(6);
	});
});

describe('DemoEngine — scenarios, policy engine & power-return abort', () => {
	it('drains battery on_battery, sets inputVoltage to 0, and recharges when returning online', () => {
		engine.start();
		// Double start is idempotent
		engine.start();

		engine.setScenario('on_battery');
		const s0 = engine.getState();
		expect(s0.ups?.onBattery).toBe(true);
		expect(s0.ups?.online).toBe(false);
		expect(s0.ups?.inputVoltage).toBe(0);
		expect(s0.ups?.status).toContain('OB');

		const charge0 = s0.ups?.charge ?? 100;
		const runtime0 = s0.ups?.runtime ?? 0;
		clock.advance(3000);
		const s1 = engine.getState();
		expect(s1.ups?.charge).toBeLessThan(charge0);
		expect(s1.ups?.runtime).toBeLessThan(runtime0);
		expect(s1.ups?.batteryVoltage).toBeLessThan(27.4);

		engine.setScenario('online');
		const afterOnlineCharge = engine.getState().ups?.charge ?? 0;
		expect(engine.getState().ups?.online).toBe(true);
		expect(engine.getState().ups?.inputVoltage).toBeCloseTo(120, 0);

		clock.advance(3000);
		expect(engine.getState().ups?.charge).toBeGreaterThan(afterOnlineCharge);
	});

	it('sets OB LB on low_battery and immediately triggers ordered shutdown when triggerOnLowBattery is enabled', () => {
		engine.start();
		engine.setScenario('low_battery');

		const s = engine.getState();
		expect(s.ups?.status).toEqual(['OB', 'LB']);
		expect(s.ups?.charge).toBe(12);
		expect(s.ups?.runtime).toBe(195);
		expect(s.ups?.batteryVoltage).toBe(22.1);
		expect(s.ups?.inputVoltage).toBe(0);
		expect(s.policy.triggered).toBe(true);

		// First enabled client (#10 pve-node-01) shuts down quickly; #20 after +5s; #30 after +8s; excluded #50 stays untouched
		clock.advance(1000);
		const byName1 = Object.fromEntries(engine.getState().clients.map((c) => [c.name, c]));
		expect(byName1['pve-node-01'].status.health).toBe('offline');
		expect(byName1['nas-storage'].status.health).toBe('online');

		clock.advance(5000);
		const byName2 = Object.fromEntries(engine.getState().clients.map((c) => [c.name, c]));
		expect(byName2['nas-storage'].status.health).toBe('offline');
		expect(byName2['rpi-dns'].status.health).toBe('online');

		clock.advance(8000);
		const byName3 = Object.fromEntries(engine.getState().clients.map((c) => [c.name, c]));
		expect(byName3['rpi-dns'].status.health).toBe('offline');
		expect(byName3['workstation-gpu'].status.lastShutdownAt).toBeNull();
	});

	it('triggers auto-shutdown after grace period on_battery and aborts remaining clients when online returns mid-sequence', () => {
		engine.start();
		engine.setScenario('on_battery');

		// 14s: still waiting on 15s grace
		clock.advance(14_000);
		expect(engine.getState().policy.triggered).toBe(false);
		expect(engine.getState().policy.nextActionAt).not.toBeNull();

		// 15s: grace elapsed -> triggers sequence; pve-node-01 shuts down after 800ms
		clock.advance(2000);
		expect(engine.getState().policy.triggered).toBe(true);
		const mid1 = Object.fromEntries(engine.getState().clients.map((c) => [c.name, c]));
		expect(mid1['pve-node-01'].status.health).toBe('offline');
		expect(mid1['nas-storage'].status.health).toBe('online');
		expect(mid1['rpi-dns'].status.health).toBe('online');

		// Restore line power before nas-storage's delay elapses
		engine.setScenario('online');
		clock.advance(20_000);
		const after = Object.fromEntries(engine.getState().clients.map((c) => [c.name, c]));
		expect(after['nas-storage'].status.health).toBe('online');
		expect(after['rpi-dns'].status.health).toBe('online');
		expect(engine.getState().policy.triggered).toBe(false);
		expect(engine.getState().log.some((l) => /abort/i.test(l.msg))).toBe(true);
	});

	it('preserves last known charge/runtime/model on unreachable and never triggers shutdown', () => {
		engine.start();
		engine.setScenario('on_battery');
		clock.advance(3000);
		const before = engine.getState().ups!;

		engine.setScenario('unreachable');
		const unreach = engine.getState();
		expect(unreach.ups?.reachable).toBe(false);
		expect(unreach.ups?.status).toEqual([]);
		expect(unreach.ups?.load).toBeNull();
		expect(unreach.ups?.inputVoltage).toBeNull();
		expect(unreach.ups?.outputVoltage).toBeNull();
		expect(unreach.ups?.batteryVoltage).toBeNull();
		expect(unreach.ups?.charge).toBe(before.charge);
		expect(unreach.ups?.runtime).toBe(before.runtime);
		expect(unreach.ups?.model).toBe('CP1500PFCLCDa');
		expect(unreach.ups?.error).toContain('ECONNREFUSED');

		clock.advance(30_000);
		expect(engine.getState().policy.triggered).toBe(false);
	});

	it('triggers immediately when chargeThresholdPct or runtimeThresholdSec is crossed on battery', async () => {
		engine.start();
		await engine.request('/api/settings', 'PATCH', {
			onBatteryGraceSec: 600,
			chargeThresholdPct: 95
		});
		engine.setScenario('on_battery');
		clock.advance(3000);
		expect(engine.getState().policy.triggered).toBe(true);
	});
});

describe('DemoEngine — UPS controls & RW variables', () => {
	it('handles beeper controls, self-test lifecycle, RW threshold updates, and rejects unsupported/invalid inputs', async () => {
		engine.start();

		await engine.request('/api/ups/control', 'POST', { command: 'beeper.mute' });
		expect(engine.getState().ups?.beeper).toBe('muted');
		await engine.request('/api/ups/control', 'POST', { command: 'beeper.disable' });
		expect(engine.getState().ups?.beeper).toBe('disabled');
		await engine.request('/api/ups/control', 'POST', { command: 'beeper.enable' });
		expect(engine.getState().ups?.beeper).toBe('enabled');

		await engine.request('/api/ups/control', 'POST', { command: 'test.battery.start.quick' });
		expect(engine.getState().ups?.testResult).toMatch(/progress/i);
		clock.advance(10_000);
		expect(engine.getState().ups?.testResult).toBe('Done and passed');

		await engine.request('/api/ups/control', 'POST', { command: 'test.battery.start.deep' });
		expect(engine.getState().ups?.testResult).toMatch(/progress/i);
		await engine.request('/api/ups/control', 'POST', { command: 'test.battery.stop' });
		expect(engine.getState().ups?.testResult).toBe('Aborted');

		// Raise battery.charge.low to 95 so OB quickly sets LB
		await engine.request('/api/ups/control', 'POST', {
			variable: 'battery.charge.low',
			value: '95'
		});
		expect(engine.getState().ups?.vars['battery.charge.low']).toBe('95');
		engine.setScenario('on_battery');
		clock.advance(3000);
		expect(engine.getState().ups?.lowBattery).toBe(true);

		await expect(
			engine.request('/api/ups/control', 'POST', { command: 'bogus.cmd' })
		).rejects.toThrow(DemoApiError);
		await expect(
			engine.request('/api/ups/control', 'POST', { variable: 'battery.charge.low', value: 'abc' })
		).rejects.toThrow(DemoApiError);
		await expect(
			engine.request('/api/ups/control', 'POST', { variable: 'unknown.var', value: '10' })
		).rejects.toThrow(DemoApiError);
	});
});

describe('DemoEngine — client CRUD, validation & per-client actions', () => {
	it('validates client fields, preserves hasAgentToken on blank PATCH, and returns 404 on unknown ID', async () => {
		await expect(
			engine.request('/api/clients', 'POST', { name: '', ip: '192.0.2.99' })
		).rejects.toMatchObject({ status: 400 });
		await expect(
			engine.request('/api/clients', 'POST', { name: 'no-net', ip: '', mac: '' })
		).rejects.toMatchObject({ status: 400 });
		await expect(
			engine.request('/api/clients', 'POST', { name: 'bad-mac', mac: 'not-a-mac' })
		).rejects.toMatchObject({ status: 400 });
		await expect(
			engine.request('/api/clients', 'POST', {
				name: 'bad-port',
				ip: '192.0.2.99',
				agentPort: 99999
			})
		).rejects.toMatchObject({ status: 400 });

		const created = (await engine.request('/api/clients', 'POST', {
			name: 'backup-pi',
			ip: '192.0.2.60',
			mac: '',
			agentToken: 'secret-token',
			shutdownOrder: 40,
			shutdownDelaySec: 4
		})) as PublicClient;
		expect(created.hasAgentToken).toBe(true);
		expect('agentToken' in created).toBe(false);

		// Blank agentToken in PATCH preserves existing hasAgentToken
		const patched = (await engine.request(`/api/clients/${created.id}`, 'PATCH', {
			notes: 'updated'
		})) as PublicClient;
		expect(patched.hasAgentToken).toBe(true);
		expect(patched.notes).toBe('updated');

		await engine.request(`/api/clients/${created.id}`, 'DELETE');
		await expect(engine.request(`/api/clients/${created.id}`, 'DELETE')).rejects.toMatchObject({
			status: 404
		});
		await expect(
			engine.request('/api/clients/does-not-exist', 'PATCH', { name: 'x' })
		).rejects.toMatchObject({ status: 404 });
	});

	it('supports ping, wake, and shutdown with expected error handling', async () => {
		const state = engine.getState();
		const pve = state.clients.find((c) => c.name === 'pve-node-01')!;
		const rpi = state.clients.find((c) => c.name === 'rpi-dns')!;
		const ws = state.clients.find((c) => c.name === 'workstation-gpu')!;

		const pingOk = (await engine.request(`/api/clients/${pve.id}/ping`, 'POST')) as {
			ok: boolean;
			latencyMs: number;
			version: string | null;
		};
		expect(pingOk.ok).toBe(true);
		expect(pingOk.latencyMs).toBeGreaterThan(0);
		expect(pingOk.version).toBe('0.1.0');

		const pingOff = (await engine.request(`/api/clients/${ws.id}/ping`, 'POST')) as {
			ok: boolean;
			error: string | null;
		};
		expect(pingOff.ok).toBe(false);
		expect(pingOff.error).toBe('EHOSTUNREACH');

		// MAC-less Raspberry Pi rejects wake with 400
		await expect(engine.request(`/api/clients/${rpi.id}/wake`, 'POST')).rejects.toMatchObject({
			status: 400
		});

		// Wake offline workstation-gpu -> boots online after ~2s
		await engine.request(`/api/clients/${ws.id}/wake`, 'POST');
		clock.advance(2500);
		expect(engine.getState().clients.find((c) => c.id === ws.id)?.status.health).toBe('online');

		// Shutdown online pve-node-01 -> transitions offline after ~800ms
		await engine.request(`/api/clients/${pve.id}/shutdown`, 'POST');
		clock.advance(1000);
		expect(engine.getState().clients.find((c) => c.id === pve.id)?.status.health).toBe('offline');

		// Logout returns { ok: true }
		await expect(engine.request('/api/auth/logout', 'POST')).resolves.toEqual({ ok: true });
	});
});

describe('DemoEngine — reset(), stop(), and subscriptions', () => {
	it('cancels all pending timers on reset() and stop() so no stale timer mutates state', async () => {
		const seen: SentinelState[] = [];
		const unsub = engine.subscribe((s) => seen.push(s));
		engine.start();

		const ws = engine.getState().clients.find((c) => c.name === 'workstation-gpu')!;
		await engine.request(`/api/clients/${ws.id}/wake`, 'POST');
		await engine.request('/api/ups/control', 'POST', { command: 'test.battery.start.quick' });
		engine.setScenario('low_battery');

		engine.reset();
		const afterReset = engine.getState();
		expect(afterReset.ups?.online).toBe(true);
		expect(afterReset.ups?.charge).toBe(100);
		expect(afterReset.ups?.testResult).toBe('Done and passed');
		expect(afterReset.policy.triggered).toBe(false);

		// Advance 30s — none of the cancelled timers should mutate state
		clock.advance(30_000);
		const afterWait = engine.getState();
		expect(afterWait.clients.find((c) => c.name === 'workstation-gpu')?.status.health).toBe(
			'offline'
		);
		expect(afterWait.clients.find((c) => c.name === 'pve-node-01')?.status.health).toBe('online');
		expect(afterWait.clients.find((c) => c.name === 'nas-storage')?.status.health).toBe('online');

		// stop() halts ticks completely
		const countBeforeStop = seen.length;
		engine.stop();
		clock.advance(10_000);
		expect(seen.length).toBe(countBeforeStop);
		unsub();
	});
});
