import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import type { NutTarget } from './nut';

// Scripted NUT server: each written command line maps to response line(s).
let responder: (line: string, sock: FakeSocket) => string | string[] | null;
let connectError: Error | null = null;
let stallConnect = false;
let lastSocket: FakeSocket | null = null;

class FakeSocket extends EventEmitter {
	written: string[] = [];
	destroyed = false;
	setEncoding() {}
	write(s: string) {
		const line = s.replace(/\n$/, '');
		this.written.push(line);
		const out = responder?.(line, this);
		if (out != null) {
			const lines = Array.isArray(out) ? out : [out];
			for (const l of lines) this.emit('data', l + '\n');
		}
	}
	destroy() {
		this.destroyed = true;
		this.emit('close');
	}
}

vi.mock('node:net', () => ({
	default: {
		createConnection: () => {
			const s = new FakeSocket();
			lastSocket = s;
			if (!stallConnect) {
				queueMicrotask(() => {
					if (connectError) s.emit('error', connectError);
					else s.emit('connect');
				});
			}
			return s;
		}
	}
}));

import { readVars, readCapabilities, runCommand, setVariable, listUps } from './nut';

const target: NutTarget = { host: '127.0.0.1', port: 3493 };
const authTarget: NutTarget = { ...target, username: 'admin', password: 'pass' };

beforeEach(() => {
	connectError = null;
	stallConnect = false;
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
	it('returns the UPS names known to upsd and sends LIST UPS with no trailing space', async () => {
		responder = (line) =>
			line === 'LIST UPS'
				? ['BEGIN LIST UPS', 'UPS cyberpower "CyberPower CP1500"', 'END LIST UPS']
				: null;
		expect(await listUps(target)).toEqual(['cyberpower']);
		expect(lastSocket?.written[0]).toBe('LIST UPS');
	});
});

describe('protocol safety and error handling', () => {
	it('rejects CR/LF/NUL in setVariable value and authenticate credentials', async () => {
		await expect(setVariable(authTarget, 'ups', 'x', '10\nINSTCMD ups load.off')).rejects.toThrow();
		await expect(setVariable(authTarget, 'ups', 'x', '10\rfoo')).rejects.toThrow();
		await expect(setVariable(authTarget, 'ups', 'x', '10\0foo')).rejects.toThrow();
		await expect(
			runCommand({ ...target, username: 'u\nbar', password: 'p' }, 'ups', 'beeper.mute')
		).rejects.toThrow();
		await expect(
			runCommand({ ...target, username: 'u', password: 'p\r\n' }, 'ups', 'beeper.mute')
		).rejects.toThrow();
	});

	it('rejects whitespace/CR/LF/NUL in ups, command, and variable name', async () => {
		await expect(readVars(target, 'ups bad')).rejects.toThrow();
		await expect(readVars(target, 'ups\nfoo')).rejects.toThrow();
		await expect(runCommand(authTarget, 'ups', 'beeper.mute extra')).rejects.toThrow();
		await expect(runCommand(authTarget, 'ups', 'beeper.mute\0')).rejects.toThrow();
		await expect(setVariable(authTarget, 'ups', 'bad name', '10')).rejects.toThrow();
		await expect(setVariable(authTarget, 'ups', 'bad\rname', '10')).rejects.toThrow();
	});

	it('skips v.type when GET TYPE returns fewer than 4 tokens', async () => {
		responder = (line) => {
			if (line === 'LIST CMD cyberpower')
				return ['BEGIN LIST CMD cyberpower', 'END LIST CMD cyberpower'];
			if (line === 'LIST RW cyberpower')
				return [
					'BEGIN LIST RW cyberpower',
					'RW cyberpower battery.charge.low "10"',
					'END LIST RW cyberpower'
				];
			if (line.startsWith('GET DESC')) return 'DESC cyberpower battery.charge.low "Low charge"';
			if (line.startsWith('GET TYPE')) return 'TYPE cyberpower battery.charge.low';
			return null;
		};
		const caps = await readCapabilities(target, 'cyberpower');
		expect(caps.rw[0].type).toBeUndefined();
	});

	it('rejects queued readLine waiters immediately on post-connect socket error without unhandled error event', async () => {
		responder = (_line, sock) => {
			queueMicrotask(() => sock.emit('error', new Error('ECONNRESET')));
			return null;
		};
		await expect(readVars(target, 'cyberpower')).rejects.toThrow('ECONNRESET');
	});

	it('rejects queued readLine waiters immediately on post-connect socket close', async () => {
		responder = (_line, sock) => {
			queueMicrotask(() => sock.emit('close'));
			return null;
		};
		await expect(readVars(target, 'cyberpower')).rejects.toThrow(/connection closed/);
	});

	it('removes timed-out readLine waiter so subsequent lines are not consumed by stale waiter', async () => {
		vi.useFakeTimers();
		try {
			responder = (line) => {
				if (line === 'LIST CMD cyberpower')
					return ['BEGIN LIST CMD cyberpower', 'END LIST CMD cyberpower'];
				if (line === 'LIST RW cyberpower')
					return [
						'BEGIN LIST RW cyberpower',
						'RW cyberpower v1 "1"',
						'RW cyberpower v2 "2"',
						'END LIST RW cyberpower'
					];
				if (line === 'GET DESC cyberpower v1') return null; // stall -> timeout
				if (line === 'GET DESC cyberpower v2') return 'DESC cyberpower v2 "Second var"';
				if (line === 'GET TYPE cyberpower v2') return 'TYPE cyberpower v2 NUMBER';
				return null;
			};
			const p = readCapabilities(target, 'cyberpower');
			await vi.advanceTimersByTimeAsync(9000);
			const caps = await p;
			expect(caps.rw[0].description).toBeUndefined();
			expect(caps.rw[1].description).toBe('Second var');
			expect(caps.rw[1].type).toBe('NUMBER');
		} finally {
			vi.useRealTimers();
		}
	});

	it('destroys socket and rejects after 5000ms connect timeout', async () => {
		vi.useFakeTimers();
		try {
			stallConnect = true;
			const p = readVars(target, 'cyberpower');
			const assertion = expect(p).rejects.toThrow(/connect timeout/i);
			await vi.advanceTimersByTimeAsync(5000);
			await assertion;
			expect(lastSocket?.destroyed).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('rejects when PASSWORD is refused after USERNAME OK', async () => {
		responder = (line) => {
			if (line.startsWith('USERNAME')) return 'OK';
			if (line.startsWith('PASSWORD')) return 'ERR INVALID-PASSWORD';
			return null;
		};
		await expect(runCommand(authTarget, 'cyberpower', 'beeper.mute')).rejects.toThrow(
			/PASSWORD rejected/
		);
	});

	it('escapes quotes and backslashes in setVariable and rejects on ERR', async () => {
		let setLine = '';
		responder = (line) => {
			if (line.startsWith('USERNAME') || line.startsWith('PASSWORD')) return 'OK';
			if (line.startsWith('SET VAR')) {
				setLine = line;
				return 'ERR READONLY';
			}
			return null;
		};
		await expect(setVariable(authTarget, 'cyberpower', 'ups.desc', 'a"b\\c')).rejects.toThrow(
			/SET ups\.desc=a"b\\c failed: ERR READONLY/
		);
		expect(setLine).toBe('SET VAR cyberpower ups.desc "a\\"b\\\\c"');
	});

	it('handles chunked TCP frames and CRLF line endings', async () => {
		responder = (line, sock) => {
			if (line === 'LIST VAR cyberpower') {
				sock.emit('data', 'BEGIN LIST VAR cyberpower\r\nVAR cyber');
				sock.emit('data', 'power battery.charge "99"\r\nEND LIST VAR');
				sock.emit('data', ' cyberpower\r\n');
			}
			return null;
		};
		await expect(readVars(target, 'cyberpower')).resolves.toEqual({ 'battery.charge': '99' });
	});

	it('rejects readLine immediately when socket closed before the read', async () => {
		responder = (line, sock) => {
			if (line === 'LIST VAR cyberpower') {
				sock.emit('data', 'BEGIN LIST VAR cyberpower\n');
				sock.emit('close');
			}
			return null;
		};
		await expect(readVars(target, 'cyberpower')).rejects.toThrow(/connection closed/);
	});

	it('joins multi-token GET TYPE and tolerates enrichment errors in readCapabilities', async () => {
		responder = (line, sock) => {
			if (line === 'LIST CMD cyberpower') {
				return ['BEGIN LIST CMD cyberpower', 'END LIST CMD cyberpower'];
			}
			if (line === 'LIST RW cyberpower') {
				return [
					'BEGIN LIST RW cyberpower',
					'RW cyberpower v1 "1"',
					'RW cyberpower v2 "2"',
					'END LIST RW cyberpower'
				];
			}
			if (line === 'GET DESC cyberpower v1') return 'DESC cyberpower v1 "First"';
			if (line === 'GET TYPE cyberpower v1') return 'TYPE cyberpower v1 RW STRING:10';
			if (line === 'GET DESC cyberpower v2') {
				sock.emit('close');
				return null;
			}
			return null;
		};
		const caps = await readCapabilities(target, 'cyberpower');
		expect(caps.rw[0]).toEqual({
			name: 'v1',
			value: '1',
			description: 'First',
			type: 'RW STRING:10'
		});
		expect(caps.rw[1]).toEqual({ name: 'v2', value: '2' });
	});
});
