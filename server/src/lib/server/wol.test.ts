import { describe, it, expect, beforeEach, vi } from 'vitest';

// Capture packets handed to socket.send and let tests steer success/failure.
const sent: Array<{ buf: Buffer; port: number; address: string }> = [];
let sendError: Error | null = null;

class FakeSocket {
	handlers: Record<string, (...a: unknown[]) => void> = {};
	once(ev: string, cb: (...a: unknown[]) => void) {
		this.handlers[ev] = cb;
		return this;
	}
	bind(cb: () => void) {
		cb();
	}
	setBroadcast() {}
	send(
		buf: Buffer,
		_off: number,
		_len: number,
		port: number,
		address: string,
		cb: (err: Error | null) => void
	) {
		sent.push({ buf, port, address });
		cb(sendError);
	}
	close() {}
}

vi.mock('node:dgram', () => ({
	default: { createSocket: () => new FakeSocket() }
}));

import { sendMagicPacket } from './wol';

beforeEach(() => {
	sent.length = 0;
	sendError = null;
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
});
