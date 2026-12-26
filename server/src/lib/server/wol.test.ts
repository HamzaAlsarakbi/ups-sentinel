import { describe, it, expect, beforeEach, vi } from 'vitest';

// Capture packets handed to socket.send and let tests steer success/failure.
const sent: Array<{ buf: Buffer; port: number; address: string }> = [];
let sendError: Error | null = null;
let broadcastError: Error | null = null;
let closeError: Error | null = null;
let emitSocketErrorOnSend = false;
let closeCount = 0;

class FakeSocket {
	handlers: Record<string, (...a: unknown[]) => void> = {};
	once(ev: string, cb: (...a: unknown[]) => void) {
		this.handlers[ev] = cb;
		return this;
	}
	bind(cb: () => void) {
		cb();
	}
	setBroadcast() {
		if (broadcastError) throw broadcastError;
	}
	send(
		buf: Buffer,
		_off: number,
		_len: number,
		port: number,
		address: string,
		cb: (err: Error | null) => void
	) {
		sent.push({ buf, port, address });
		if (emitSocketErrorOnSend) {
			this.handlers.error?.(new Error('socket boom'));
		}
		cb(sendError);
	}
	close() {
		closeCount++;
		if (closeError) throw closeError;
	}
}

vi.mock('node:dgram', () => ({
	default: { createSocket: () => new FakeSocket() }
}));

import { sendMagicPacket, isValidMac } from './wol';

beforeEach(() => {
	sent.length = 0;
	sendError = null;
	broadcastError = null;
	closeError = null;
	emitSocketErrorOnSend = false;
	closeCount = 0;
});

describe('sendMagicPacket', () => {
	it('rejects an invalid MAC address', () => {
		// parseMac runs synchronously before the send promise is created.
		expect(() => sendMagicPacket('not-a-mac')).toThrow(/Invalid MAC/);
		expect(() => sendMagicPacket('00:11:22:33:44')).toThrow(/Invalid MAC/);
	});

	it('builds a 102-byte magic packet: 6×0xFF then the MAC ×16', async () => {
		await sendMagicPacket('01:02:03:04:05:06');
		const { buf } = sent[0];
		expect(buf).toHaveLength(102);
		expect([...buf.subarray(0, 6)]).toEqual([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
		// First and last MAC repetition.
		expect([...buf.subarray(6, 12)]).toEqual([1, 2, 3, 4, 5, 6]);
		expect([...buf.subarray(96, 102)]).toEqual([1, 2, 3, 4, 5, 6]);
	});

	it('accepts MACs with dashes or no separators', async () => {
		await sendMagicPacket('aabbccddeeff');
		expect([...sent[0].buf.subarray(6, 12)]).toEqual([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
	});

	it('defaults to broadcast 255.255.255.255 port 9, sent 3 times', async () => {
		await sendMagicPacket('01:02:03:04:05:06');
		expect(sent).toHaveLength(3);
		expect(sent[0].address).toBe('255.255.255.255');
		expect(sent[0].port).toBe(9);
	});

	it('honours custom address/port/count', async () => {
		await sendMagicPacket('01:02:03:04:05:06', { address: '192.168.1.255', port: 7, count: 1 });
		expect(sent).toHaveLength(1);
		expect(sent[0].address).toBe('192.168.1.255');
		expect(sent[0].port).toBe(7);
	});

	it('rejects when the socket send fails', async () => {
		sendError = new Error('network down');
		await expect(sendMagicPacket('01:02:03:04:05:06')).rejects.toThrow('network down');
	});

	it('rejects MACs with extra characters and accepts :, -, ., and bare 12-hex formats', async () => {
		expect(isValidMac('zzzz01:02:03:04:05:06hello')).toBe(false);
		expect(() => sendMagicPacket('zzzz01:02:03:04:05:06hello')).toThrow(/Invalid MAC/);
		expect(isValidMac('01:02:03:04:05:06')).toBe(true);
		expect(isValidMac('01-02-03-04-05-06')).toBe(true);
		expect(isValidMac('0102.0304.0506')).toBe(true);
		expect(isValidMac('aabbccddeeff')).toBe(true);
		await sendMagicPacket('01-02-03-04-05-06', { count: 1 });
		await sendMagicPacket('0102.0304.0506', { count: 1 });
		expect(sent).toHaveLength(2);
	});

	it('rejects invalid port or count <= 0', () => {
		expect(() => sendMagicPacket('01:02:03:04:05:06', { port: 0 })).toThrow(/Invalid port/);
		expect(() => sendMagicPacket('01:02:03:04:05:06', { port: 70000 })).toThrow(/Invalid port/);
		expect(() => sendMagicPacket('01:02:03:04:05:06', { port: 9.5 })).toThrow(/Invalid port/);
		expect(() => sendMagicPacket('01:02:03:04:05:06', { count: 0 })).toThrow(/Invalid count/);
		expect(() => sendMagicPacket('01:02:03:04:05:06', { count: -2 })).toThrow(/Invalid count/);
		expect(() => sendMagicPacket('01:02:03:04:05:06', { count: 1.5 })).toThrow(/Invalid count/);
	});

	it('defaults empty address to 255.255.255.255 and swallows socket.close() throws', async () => {
		closeError = new Error('already closed');
		await sendMagicPacket('01:02:03:04:05:06', { address: '', count: 1 });
		expect(sent[0].address).toBe('255.255.255.255');
		expect(closeCount).toBe(1);
	});

	it('guards against double socket.close() and setBroadcast errors', async () => {
		emitSocketErrorOnSend = true;
		sendError = new Error('send failed');
		await expect(sendMagicPacket('01:02:03:04:05:06', { count: 1 })).rejects.toThrow('socket boom');
		expect(closeCount).toBe(1);

		closeCount = 0;
		emitSocketErrorOnSend = false;
		sendError = null;
		broadcastError = new Error('EACCES');
		await expect(sendMagicPacket('01:02:03:04:05:06', { count: 1 })).rejects.toThrow('EACCES');
		expect(closeCount).toBe(1);
	});
});
