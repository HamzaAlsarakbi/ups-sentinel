import net from 'node:net';
import type { UpsCapabilities, RwVariable } from '$lib/types';

export interface NutTarget {
	host: string;
	port: number;
	username?: string;
	password?: string;
}

const CONNECT_TIMEOUT_MS = 5000;
const OP_TIMEOUT_MS = 8000;

function assertToken(value: string, label: string) {
	if (!value || /[\s\r\n\0]/.test(value)) {
		throw new Error(`Invalid NUT ${label}`);
	}
}

function assertLineSafe(value: string, label: string) {
	if (/[\r\n\0]/.test(value)) {
		throw new Error(`Invalid NUT ${label}`);
	}
}

/** Split a NUT protocol line into tokens, honouring "quoted strings" with backslash escapes. */
function tokenize(line: string): string[] {
	const tokens: string[] = [];
	let i = 0;
	while (i < line.length) {
		while (i < line.length && line[i] === ' ') i++;
		if (i >= line.length) break;
		if (line[i] === '"') {
			i++;
			let buf = '';
			while (i < line.length && line[i] !== '"') {
				if (line[i] === '\\') {
					i++;
					buf += line[i] ?? '';
				} else {
					buf += line[i];
				}
				i++;
			}
			i++; // closing quote
			tokens.push(buf);
		} else {
			let buf = '';
			while (i < line.length && line[i] !== ' ') {
				buf += line[i];
				i++;
			}
			tokens.push(buf);
		}
	}
	return tokens;
}

interface Waiter {
	resolve: (line: string) => void;
	reject: (err: Error) => void;
	timer: ReturnType<typeof setTimeout>;
}

/** Minimal line-oriented wrapper over a TCP socket speaking the NUT protocol. */
class Conn {
	private buf = '';
	private lines: string[] = [];
	private waiters: Waiter[] = [];
	private closed = false;
	private fatalError: Error | null = null;

	constructor(private sock: net.Socket) {
		sock.setEncoding('utf8');
		sock.on('data', (d: string) => this.onData(d));
		sock.on('error', (err: Error) => this.failAll(err));
		sock.on('close', () => this.failAll(new Error('connection closed')));
	}

	private failAll(err: Error) {
		this.closed = true;
		if (!this.fatalError) this.fatalError = err;
		const pending = this.waiters.splice(0);
		for (const w of pending) {
			clearTimeout(w.timer);
			w.reject(this.fatalError);
		}
	}

	private onData(d: string) {
		this.buf += d;
		let idx: number;
		while ((idx = this.buf.indexOf('\n')) >= 0) {
			const line = this.buf.slice(0, idx).replace(/\r$/, '');
			this.buf = this.buf.slice(idx + 1);
			const w = this.waiters.shift();
			if (w) {
				clearTimeout(w.timer);
				w.resolve(line);
			} else {
				this.lines.push(line);
			}
		}
	}

	readLine(): Promise<string> {
		const l = this.lines.shift();
		if (l !== undefined) return Promise.resolve(l);
		if (this.closed) return Promise.reject(this.fatalError ?? new Error('connection closed'));
		return new Promise((resolve, reject) => {
			const waiter: Waiter = {
				resolve,
				reject,
				timer: setTimeout(() => {
					const idx = this.waiters.indexOf(waiter);
					if (idx >= 0) this.waiters.splice(idx, 1);
					reject(new Error('NUT read timeout'));
				}, OP_TIMEOUT_MS)
			};
			this.waiters.push(waiter);
		});
	}

	write(s: string) {
		this.sock.write(s + '\n');
	}

	destroy() {
		try {
			this.sock.destroy();
		} catch {
			/* ignore */
		}
	}
}

function connect(target: NutTarget): Promise<Conn> {
	return new Promise((resolve, reject) => {
		const sock = net.createConnection({ host: target.host, port: target.port });
		const onConnect = () => {
			clearTimeout(timer);
			sock.off('error', onError);
			resolve(new Conn(sock));
		};
		const onError = (err: Error) => {
			clearTimeout(timer);
			sock.off('connect', onConnect);
			reject(err);
		};
		const timer = setTimeout(() => {
			sock.off('connect', onConnect);
			sock.off('error', onError);
			sock.destroy();
			reject(new Error(`NUT connect timeout to ${target.host}:${target.port}`));
		}, CONNECT_TIMEOUT_MS);
		sock.once('connect', onConnect);
		sock.once('error', onError);
	});
}

async function authenticate(conn: Conn, target: NutTarget) {
	if (!target.username || !target.password) {
		throw new Error('NUT username/password required for this operation (set NUT_USER / NUT_PASS)');
	}
	assertLineSafe(target.username, 'username');
	assertLineSafe(target.password, 'password');
	conn.write(`USERNAME ${target.username}`);
	const u = await conn.readLine();
	if (!u.startsWith('OK')) throw new Error(`NUT USERNAME rejected: ${u}`);
	conn.write(`PASSWORD ${target.password}`);
	const p = await conn.readLine();
	if (!p.startsWith('OK')) throw new Error(`NUT PASSWORD rejected: ${p}`);
}

async function readList(conn: Conn, kind: string, ups: string): Promise<string[][]> {
	conn.write(ups ? `LIST ${kind} ${ups}` : `LIST ${kind}`);
	const rows: string[][] = [];
	for (;;) {
		const line = await conn.readLine();
		if (line.startsWith('ERR')) throw new Error(`NUT error: ${line}`);
		if (line.startsWith(`BEGIN LIST ${kind}`)) continue;
		if (line.startsWith(`END LIST ${kind}`)) break;
		rows.push(tokenize(line));
	}
	return rows;
}

async function withConn<T>(target: NutTarget, fn: (conn: Conn) => Promise<T>): Promise<T> {
	const conn = await connect(target);
	try {
		return await fn(conn);
	} finally {
		try {
			conn.write('LOGOUT');
		} catch {
			/* ignore */
		}
		conn.destroy();
	}
}

/** Read every variable for a UPS (LIST VAR). */
export async function readVars(target: NutTarget, ups: string): Promise<Record<string, string>> {
	assertToken(ups, 'ups');
	return withConn(target, async (conn) => {
		const rows = await readList(conn, 'VAR', ups);
		const out: Record<string, string> = {};
		for (const r of rows) {
			// r = ["VAR", ups, name, value]
			if (r[0] === 'VAR' && r.length >= 4) out[r[2]] = r[3];
		}
		return out;
	});
}

/** List available instant commands and settable variables. */
export async function readCapabilities(target: NutTarget, ups: string): Promise<UpsCapabilities> {
	assertToken(ups, 'ups');
	return withConn(target, async (conn) => {
		const cmdRows = await readList(conn, 'CMD', ups);
		const commands = cmdRows.filter((r) => r[0] === 'CMD' && r.length >= 3).map((r) => r[2]);

		const rwRows = await readList(conn, 'RW', ups);
		const rw: RwVariable[] = rwRows
			.filter((r) => r[0] === 'RW' && r.length >= 4)
			.map((r) => ({ name: r[2], value: r[3] }));

		// Enrich rw entries with description/type where available.
		for (const v of rw) {
			try {
				conn.write(`GET DESC ${ups} ${v.name}`);
				const d = await conn.readLine();
				const dt = tokenize(d);
				if (dt[0] === 'DESC' && dt.length >= 4) v.description = dt[3];
				conn.write(`GET TYPE ${ups} ${v.name}`);
				const t = await conn.readLine();
				const tt = tokenize(t);
				if (tt[0] === 'TYPE' && tt.length >= 4) v.type = tt.slice(3).join(' ');
			} catch {
				/* best-effort enrichment */
			}
		}
		return { commands, rw };
	});
}

/** Run an instant command (requires a NUT user with the relevant instcmds permission). */
export async function runCommand(target: NutTarget, ups: string, command: string): Promise<void> {
	assertToken(ups, 'ups');
	assertToken(command, 'command');
	return withConn(target, async (conn) => {
		await authenticate(conn, target);
		conn.write(`INSTCMD ${ups} ${command}`);
		const r = await conn.readLine();
		if (!r.startsWith('OK')) throw new Error(`INSTCMD ${command} failed: ${r}`);
	});
}

/** Set a writable variable (requires a NUT user with SET permission). */
export async function setVariable(
	target: NutTarget,
	ups: string,
	name: string,
	value: string
): Promise<void> {
	assertToken(ups, 'ups');
	assertToken(name, 'variable name');
	assertLineSafe(value, 'variable value');
	return withConn(target, async (conn) => {
		await authenticate(conn, target);
		conn.write(`SET VAR ${ups} ${name} "${value.replace(/(["\\])/g, '\\$1')}"`);
		const r = await conn.readLine();
		if (!r.startsWith('OK')) throw new Error(`SET ${name}=${value} failed: ${r}`);
	});
}

/** List UPS names known to upsd (used for diagnostics / setup). */
export async function listUps(target: NutTarget): Promise<string[]> {
	return withConn(target, async (conn) => {
		const rows = await readList(conn, 'UPS', '');
		return rows.filter((r) => r[0] === 'UPS' && r.length >= 2).map((r) => r[1]);
	});
}
