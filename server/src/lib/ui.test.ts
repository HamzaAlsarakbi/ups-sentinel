import { describe, it, expect } from 'vitest';
import type { UpsSnapshot } from '$lib/types';
import {
	fmtRuntime,
	fmtTime,
	deriveUpsBadge,
	clientBadge,
	formatEstimatedWatts,
	formatPingMessage,
	buildClientPayload,
	sanitizeRedirect,
	loginErrorMessage,
	type ClientForm
} from './ui';

function mkUps(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: ['OL'],
		online: true,
		onBattery: false,
		lowBattery: false,
		charge: 100,
		runtime: 1800,
		load: 25,
		realpowerNominal: 900,
		inputVoltage: 120,
		outputVoltage: 120,
		batteryVoltage: 27,
		beeper: 'enabled',
		testResult: 'No test initiated',
		model: 'CP1500',
		mfr: 'CyberPower',
		serial: '123',
		vars: {},
		updatedAt: 1700000000000,
		...over
	};
}

describe('fmtRuntime', () => {
	it('formats null and seconds across minute and hour boundaries', () => {
		expect(fmtRuntime(null)).toBe('—');
		expect(fmtRuntime(0)).toBe('0m 0s');
		expect(fmtRuntime(59)).toBe('0m 59s');
		expect(fmtRuntime(60)).toBe('1m 0s');
		expect(fmtRuntime(3599)).toBe('59m 59s');
		expect(fmtRuntime(3600)).toBe('1h 0m');
		expect(fmtRuntime(5430)).toBe('1h 30m');
		expect(fmtRuntime(65.9)).toBe('1m 5s');
	});
});

describe('fmtTime', () => {
	it('returns dash for null or 0 and locale time string for valid timestamps', () => {
		expect(fmtTime(null)).toBe('—');
		expect(fmtTime(0)).toBe('—');
		const ts = Date.UTC(2026, 0, 1, 12, 34, 56);
		expect(fmtTime(ts)).toBe(new Date(ts).toLocaleTimeString());
	});
});

describe('deriveUpsBadge', () => {
	it('handles all five badge states and priority rules', () => {
		expect(deriveUpsBadge(null)).toEqual({ cls: 'danger', text: 'NUT UNREACHABLE' });
		expect(deriveUpsBadge(mkUps({ reachable: false, lowBattery: true }))).toEqual({
			cls: 'danger',
			text: 'NUT UNREACHABLE'
		});
		expect(deriveUpsBadge(mkUps({ lowBattery: true, onBattery: true, online: true }))).toEqual({
			cls: 'danger',
			text: 'LOW BATTERY'
		});
		expect(deriveUpsBadge(mkUps({ lowBattery: false, onBattery: true, online: true }))).toEqual({
			cls: 'warn',
			text: 'ON BATTERY'
		});
		expect(deriveUpsBadge(mkUps({ lowBattery: false, onBattery: false, online: true }))).toEqual({
			cls: 'ok',
			text: 'ON LINE'
		});
		expect(deriveUpsBadge(mkUps({ lowBattery: false, onBattery: false, online: false }))).toEqual({
			cls: 'muted',
			text: 'UNKNOWN'
		});
	});
});

describe('clientBadge', () => {
	it('maps health values to badge classes', () => {
		expect(clientBadge('online')).toBe('ok');
		expect(clientBadge('offline')).toBe('danger');
		expect(clientBadge('unknown')).toBe('muted');
		expect(clientBadge('other')).toBe('muted');
	});
});

describe('formatEstimatedWatts', () => {
	it('computes rounded wattage and handles zero load vs null/zero nominal', () => {
		expect(formatEstimatedWatts(null, 900)).toBeNull();
		expect(formatEstimatedWatts(25, null)).toBeNull();
		expect(formatEstimatedWatts(25, 0)).toBeNull();
		expect(formatEstimatedWatts(0, 900)).toBe(0);
		expect(formatEstimatedWatts(33, 900)).toBe(297);
		expect(formatEstimatedWatts(33, 910)).toBe(300);
	});
});

describe('formatPingMessage', () => {
	it('formats reachable messages with and without agent version', () => {
		expect(formatPingMessage({ ok: true, latencyMs: 12, version: '0.1.0' })).toEqual({
			ok: true,
			text: 'reachable · 12ms · agent 0.1.0'
		});
		expect(formatPingMessage({ ok: true, latencyMs: 7, version: null })).toEqual({
			ok: true,
			text: 'reachable · 7ms'
		});
	});

	it('formats unreachable messages with and without error detail', () => {
		expect(formatPingMessage({ ok: false, error: 'timed out' })).toEqual({
			ok: false,
			text: 'unreachable · timed out'
		});
		expect(formatPingMessage({ ok: false, error: null })).toEqual({
			ok: false,
			text: 'unreachable · no response'
		});
		expect(formatPingMessage({ ok: false })).toEqual({
			ok: false,
			text: 'unreachable · no response'
		});
	});
});

describe('buildClientPayload', () => {
	const baseForm: ClientForm = {
		name: 'workstation',
		mac: 'aa:bb:cc:dd:ee:ff',
		ip: '192.168.1.50',
		agentPort: 8765,
		broadcastAddr: '255.255.255.255',
		wolPort: 9,
		shutdownOrder: 100,
		shutdownDelaySec: 5,
		enabled: true,
		os: 'linux',
		notes: 'desk'
	};

	it('always includes agentToken on create, defaulting undefined to empty string', () => {
		expect(buildClientPayload({ ...baseForm })).toEqual({ ...baseForm, agentToken: '' });
		expect(buildClientPayload({ ...baseForm, agentToken: 'tok-1' })).toEqual({
			...baseForm,
			agentToken: 'tok-1'
		});
	});

	it('omits agentToken on edit when blank or undefined, and includes it when non-empty', () => {
		const blankEdit = buildClientPayload({ ...baseForm, id: 'c1', agentToken: '' });
		expect('agentToken' in blankEdit).toBe(false);
		expect('id' in blankEdit).toBe(false);

		const undefinedEdit = buildClientPayload({ ...baseForm, id: 'c1' });
		expect('agentToken' in undefinedEdit).toBe(false);

		const rotatedEdit = buildClientPayload({ ...baseForm, id: 'c1', agentToken: 'new-secret' });
		expect(rotatedEdit.agentToken).toBe('new-secret');
	});
});

describe('sanitizeRedirect', () => {
	it('allows safe internal paths and rejects external or relative targets', () => {
		expect(sanitizeRedirect(null)).toBe('/');
		expect(sanitizeRedirect('')).toBe('/');
		expect(sanitizeRedirect('/')).toBe('/');
		expect(sanitizeRedirect('/clients?x=1')).toBe('/clients?x=1');
		expect(sanitizeRedirect('//evil.com')).toBe('/');
		expect(sanitizeRedirect('https://evil.com')).toBe('/');
		expect(sanitizeRedirect('javascript:alert(1)')).toBe('/');
		expect(sanitizeRedirect('relative')).toBe('/');
	});
});

describe('loginErrorMessage', () => {
	it('returns specific messages for 401 and 429 and a generic message otherwise', () => {
		expect(loginErrorMessage(401)).toBe('Incorrect password');
		expect(loginErrorMessage(429)).toBe('Too many failed attempts. Wait a minute and try again.');
		expect(loginErrorMessage(500)).toBe('Sign in failed (HTTP 500)');
		expect(loginErrorMessage(503)).toBe('Sign in failed (HTTP 503)');
	});
});
