import { EventEmitter } from 'node:events';
import type { LogEntry, SentinelState } from '$lib/types';

class Bus extends EventEmitter {
	private logBuffer: LogEntry[] = [];
	private readonly maxLog = 200;

	constructor() {
		super();
		this.setMaxListeners(0); // many SSE subscribers
	}

	publishState(state: SentinelState) {
		this.emit('state', state);
	}

	onState(fn: (state: SentinelState) => void): () => void {
		this.on('state', fn);
		return () => this.off('state', fn);
	}

	log(level: LogEntry['level'], msg: string) {
		const entry: LogEntry = { ts: Date.now(), level, msg };
		this.logBuffer.push(entry);
		if (this.logBuffer.length > this.maxLog) this.logBuffer.shift();
		// eslint-disable-next-line no-console
		console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](
			`[sentinel] ${msg}`
		);
		this.emit('log', entry);
	}

	recentLog(): LogEntry[] {
		return [...this.logBuffer];
	}
}

export const bus = new Bus();
