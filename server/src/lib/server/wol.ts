import dgram from 'node:dgram';

const MAC_PATTERNS = [
	/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/,
	/^[0-9a-fA-F]{2}(-[0-9a-fA-F]{2}){5}$/,
	/^[0-9a-fA-F]{4}(\.[0-9a-fA-F]{4}){2}$/,
	/^[0-9a-fA-F]{12}$/
];

export function isValidMac(mac: string): boolean {
	return MAC_PATTERNS.some((re) => re.test(mac));
}

function parseMac(mac: string): Buffer {
	if (!isValidMac(mac)) throw new Error(`Invalid MAC address: ${mac}`);
	const hex = mac.replace(/[^0-9a-fA-F]/g, '');
	return Buffer.from(hex, 'hex');
}

/**
 * Send a Wake-on-LAN magic packet: 6 bytes of 0xFF followed by the target MAC
 * repeated 16 times (102 bytes), as a broadcast UDP datagram.
 */
export function sendMagicPacket(
	mac: string,
	opts: { address?: string; port?: number; count?: number } = {}
): Promise<void> {
	const address = opts.address || '255.255.255.255';
	const port = opts.port ?? 9;
	const count = opts.count ?? 3;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`Invalid port: ${port}`);
	}
	if (!Number.isInteger(count) || count < 1) {
		throw new Error(`Invalid count: ${count}`);
	}
	const macBuf = parseMac(mac);

	const packet = Buffer.alloc(102, 0xff);
	for (let i = 0; i < 16; i++) {
		macBuf.copy(packet, 6 + i * 6);
	}

	return new Promise((resolve, reject) => {
		const socket = dgram.createSocket('udp4');
		let settled = false;
		const finish = (err?: Error) => {
			if (settled) return;
			settled = true;
			try {
				socket.close();
			} catch {
				/* ignore */
			}
			if (err) reject(err);
			else resolve();
		};

		socket.once('error', (err: Error) => finish(err));
		socket.bind(() => {
			try {
				socket.setBroadcast(true);
			} catch (err) {
				finish(err as Error);
				return;
			}
			let sent = 0;
			for (let i = 0; i < count; i++) {
				socket.send(packet, 0, packet.length, port, address, (err: Error | null) => {
					if (err) {
						finish(err);
						return;
					}
					sent++;
					if (sent === count) finish();
				});
			}
		});
	});
}
