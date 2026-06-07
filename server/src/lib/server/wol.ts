import dgram from 'node:dgram';

function parseMac(mac: string): Buffer {
	const hex = mac.replace(/[^0-9a-fA-F]/g, '');
	if (hex.length !== 12) throw new Error(`Invalid MAC address: ${mac}`);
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
	const macBuf = parseMac(mac);

	const packet = Buffer.alloc(102, 0xff);
	for (let i = 0; i < 16; i++) {
		macBuf.copy(packet, 6 + i * 6);
	}

	return new Promise((resolve, reject) => {
		const socket = dgram.createSocket('udp4');
		socket.once('error', (err: Error) => {
			socket.close();
			reject(err);
		});
		socket.bind(() => {
			socket.setBroadcast(true);
			let sent = 0;
			let failed = false;
			for (let i = 0; i < count; i++) {
				socket.send(packet, 0, packet.length, port, address, (err: Error | null) => {
					if (err && !failed) {
						failed = true;
						socket.close();
						reject(err);
						return;
					}
					sent++;
					if (sent === count && !failed) {
						socket.close();
						resolve();
					}
				});
			}
		});
	});
}
