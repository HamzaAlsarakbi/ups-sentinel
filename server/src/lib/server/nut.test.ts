import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { NutTarget } from './nut';

// Scripted NUT server: each written command line maps to response line(s).
let responder: (line: string) => string | string[] | null;
let connectError: Error | null = null;

class FakeSocket extends EventEmitter {
	written: string[] = [];
	setEncoding() {}
	write(s: string) {
		const line = s.replace(/\n$/, '');
		this.written.push(line);
		const out = responder?.(line.trim());
		if (out != null) {
			const lines = Array.isArray(out) ? out : [out];
			for (const l of lines) this.emit('data', l + '\n');
		}
	}
	destroy() {
		this.emit('close');
	}
}

vi.mock('node:net', () => ({
	default: {
		createConnection: () => {
			const s = new FakeSocket();
			queueMicrotask(() => {
				if (connectError) s.emit('error', connectError);
				else s.emit('connect');
			});
			return s;
		}
	}
}));

import { readVars, readCapabilities, runCommand, setVariable, listUps } from './nut';

const target: NutTarget = { host: '127.0.0.1', port: 3493 };
const authTarget: NutTarget = { ...target, username: 'admin', password: 'pass' };

beforeEach(() => {
	connectError = null;
	responder = () => null;
});

describe('readVars', () => {
	it('parses VAR rows, including quoted values with spaces', async () => {
		responder = (line) =>
			line === 'LIST VAR cyberpower'
				? [
						'BEGIN LIST VAR cyberpower',
						'VAR cyberpower battery.charge "100"',
						'VAR cyberpower ups.status "OL OB"',
						'VAR cyberpower short', // <4 tokens — ignored
						'END LIST VAR cyberpower'
					]
				: null;
		const vars = await readVars(target, 'cyberpower');
		expect(vars).toEqual({ 'battery.charge': '100', 'ups.status': 'OL OB' });
	});

	it('honours backslash escapes inside quoted strings', async () => {
		responder = (line) =>
			line === 'LIST VAR cyberpower'
				? ['BEGIN LIST VAR cyberpower', 'VAR cyberpower x "a\\"b"', 'END LIST VAR cyberpower']
				: null;
		const vars = await readVars(target, 'cyberpower');
		expect(vars.x).toBe('a"b');
	});

	it('rejects on a NUT ERR response', async () => {
		responder = (line) => (line === 'LIST VAR cyberpower' ? 'ERR ACCESS-DENIED' : null);
		await expect(readVars(target, 'cyberpower')).rejects.toThrow(/NUT error/);
	});

	it('rejects when the connection fails', async () => {
		connectError = new Error('ECONNREFUSED');
		await expect(readVars(target, 'cyberpower')).rejects.toThrow('ECONNREFUSED');
	});
});

describe('readCapabilities', () => {
	it('lists commands and settable variables with description/type', async () => {
		responder = (line) => {
			if (line === 'LIST CMD cyberpower')
				return [
					'BEGIN LIST CMD cyberpower',
					'CMD cyberpower beeper.disable',
					'CMD cyberpower test.battery.start',
					'END LIST CMD cyberpower'
				];
			if (line === 'LIST RW cyberpower')
				return [
					'BEGIN LIST RW cyberpower',
					'RW cyberpower battery.charge.low "10"',
					'END LIST RW cyberpower'
				];
			if (line === 'GET DESC cyberpower battery.charge.low')
				return 'DESC cyberpower battery.charge.low "Low battery threshold"';
			if (line === 'GET TYPE cyberpower battery.charge.low')
				return 'TYPE cyberpower battery.charge.low NUMBER';
			return null;
		};
		const caps = await readCapabilities(target, 'cyberpower');
		expect(caps.commands).toEqual(['beeper.disable', 'test.battery.start']);
		expect(caps.rw).toEqual([
			{
				name: 'battery.charge.low',
				value: '10',
				description: 'Low battery threshold',
				type: 'NUMBER'
			}
		]);
	});
});

describe('runCommand', () => {
	it('authenticates then runs the instant command', async () => {
		const seen: string[] = [];
		responder = (line) => {
			seen.push(line);
			if (line.startsWith('USERNAME')) return 'OK';
			if (line.startsWith('PASSWORD')) return 'OK';
			if (line === 'INSTCMD cyberpower beeper.disable') return 'OK';
			return null;
		};
		await runCommand(authTarget, 'cyberpower', 'beeper.disable');
		expect(seen).toContain('USERNAME admin');
		expect(seen).toContain('INSTCMD cyberpower beeper.disable');
	});

	it('requires credentials', async () => {
		await expect(runCommand(target, 'cyberpower', 'beeper.disable')).rejects.toThrow(
			/username\/password required/
		);
	});

	it('rejects when the command is refused', async () => {
		responder = (line) => {
			if (line.startsWith('USERNAME') || line.startsWith('PASSWORD')) return 'OK';
			if (line.startsWith('INSTCMD')) return 'ERR CMD-NOT-SUPPORTED';
			return null;
		};
		await expect(runCommand(authTarget, 'cyberpower', 'nope')).rejects.toThrow(/INSTCMD/);
	});

	it('rejects when authentication is denied', async () => {
		responder = (line) => (line.startsWith('USERNAME') ? 'ERR ACCESS-DENIED' : null);
		await expect(runCommand(authTarget, 'cyberpower', 'beeper.disable')).rejects.toThrow(
			/USERNAME rejected/
		);
	});
});

describe('setVariable', () => {
	it('sets a writable variable, escaping quotes in the value', async () => {
		let setLine = '';
		responder = (line) => {
			if (line.startsWith('USERNAME') || line.startsWith('PASSWORD')) return 'OK';
			if (line.startsWith('SET VAR')) {
				setLine = line;
				return 'OK';
			}
			return null;
		};
		await setVariable(authTarget, 'cyberpower', 'battery.charge.low', '15');
		expect(setLine).toBe('SET VAR cyberpower battery.charge.low "15"');
	});
});

describe('listUps', () => {
	it('returns the UPS names known to upsd', async () => {
		responder = (line) =>
			line === 'LIST UPS'
				? ['BEGIN LIST UPS', 'UPS cyberpower "CyberPower CP1500"', 'END LIST UPS']
				: null;
		expect(await listUps(target)).toEqual(['cyberpower']);
	});
});
