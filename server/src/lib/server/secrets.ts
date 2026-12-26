import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config';
import { bus } from './events';
import { ValidationError } from './store';
import type { CredentialSource } from '$lib/types';

interface StoredSecrets {
	discordWebhookUrl?: string;
	telegramBotToken?: string;
}

interface EncryptedEnvelope {
	v: 1;
	alg: 'aes-256-gcm';
	iv: string;
	tag: string;
	data: string;
}

const HEX_KEY_RE = /^[0-9a-fA-F]{64}$/;
const ALLOWED_DISCORD_HOSTS = new Set([
	'discord.com',
	'discordapp.com',
	'canary.discord.com',
	'ptb.discord.com'
]);
const DISCORD_PATH_RE = /^\/api(?:\/v\d+)?\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;
const TELEGRAM_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
const TELEGRAM_CHAT_ID_RE = /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/;

export function validateDiscordWebhookUrl(raw: string): string {
	if (typeof raw !== 'string') {
		throw new ValidationError('Discord webhook URL must be a string');
	}
	const trimmed = raw.trim();
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		throw new ValidationError('Discord webhook URL must be a valid HTTPS URL');
	}
	if (url.protocol !== 'https:') {
		throw new ValidationError('Discord webhook URL must use HTTPS');
	}
	if (!ALLOWED_DISCORD_HOSTS.has(url.hostname.toLowerCase())) {
		throw new ValidationError('Discord webhook URL must use an official Discord host');
	}
	if (url.username || url.password || url.port || url.search || url.hash) {
		throw new ValidationError(
			'Discord webhook URL must not include credentials, port, query, or hash'
		);
	}
	if (!DISCORD_PATH_RE.test(url.pathname)) {
		throw new ValidationError('Discord webhook URL path is invalid');
	}
	return url.toString();
}

export function validateTelegramBotToken(raw: string): string {
	if (typeof raw !== 'string') {
		throw new ValidationError('Telegram bot token must be a string');
	}
	const trimmed = raw.trim();
	if (!TELEGRAM_TOKEN_RE.test(trimmed)) {
		throw new ValidationError('Telegram bot token format is invalid');
	}
	return trimmed;
}

export function validateTelegramChatId(raw: string): string {
	if (typeof raw !== 'string') {
		throw new ValidationError('Telegram chat ID must be a string');
	}
	const trimmed = raw.trim();
	if (trimmed === '') return '';
	if (!TELEGRAM_CHAT_ID_RE.test(trimmed)) {
		throw new ValidationError('Telegram chat ID must be numeric or @username');
	}
	return trimmed;
}

function credentialsFile(): string {
	return path.join(config.dataDir, 'credentials.enc');
}

function keyFile(): string {
	return path.join(config.dataDir, '.secret-key');
}

let cachedKey: Buffer | null = null;
let loaded = false;
let stored: StoredSecrets = {};
let credentialsUnreadable = false;
let writeQueue: Promise<void> = Promise.resolve();

function resolveKeyForRead(): Buffer | null {
	if (cachedKey) return cachedKey;
	if (config.secretKey) {
		cachedKey = HEX_KEY_RE.test(config.secretKey)
			? Buffer.from(config.secretKey, 'hex')
			: crypto.scryptSync(config.secretKey, 'ups-sentinel-secrets-v1', 32);
		return cachedKey;
	}
	try {
		const raw = fs.readFileSync(keyFile(), 'utf8').trim();
		if (!HEX_KEY_RE.test(raw)) return null;
		cachedKey = Buffer.from(raw, 'hex');
		return cachedKey;
	} catch {
		return null;
	}
}

async function atomicWriteFile(target: string, content: string): Promise<void> {
	await fsp.mkdir(config.dataDir, { recursive: true });
	const tmp = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
	let fh: fsp.FileHandle | null = null;
	try {
		fh = await fsp.open(tmp, 'w', 0o600);
		await fh.writeFile(content, 'utf8');
		await fh.sync();
		await fh.close();
		fh = null;
		await fsp.rename(tmp, target);
	} catch (err) {
		if (fh) await fh.close().catch(() => {});
		await fsp.unlink(tmp).catch(() => {});
		throw err;
	}
}

async function resolveKeyForWrite(): Promise<Buffer> {
	const existing = resolveKeyForRead();
	if (existing) return existing;

	const generated = crypto.randomBytes(32);
	await atomicWriteFile(keyFile(), `${generated.toString('hex')}\n`);
	cachedKey = generated;
	bus.log(
		'info',
		'Generated DATA_DIR/.secret-key for credential encryption; set SENTINEL_SECRET_KEY to keep the key outside DATA_DIR'
	);
	return generated;
}

function decryptEnvelope(raw: string, key: Buffer): StoredSecrets {
	const parsed = JSON.parse(raw) as Partial<EncryptedEnvelope>;
	if (
		!parsed ||
		typeof parsed !== 'object' ||
		parsed.v !== 1 ||
		parsed.alg !== 'aes-256-gcm' ||
		typeof parsed.iv !== 'string' ||
		typeof parsed.tag !== 'string' ||
		typeof parsed.data !== 'string'
	) {
		throw new Error('invalid envelope');
	}
	const iv = Buffer.from(parsed.iv, 'base64');
	const tag = Buffer.from(parsed.tag, 'base64');
	const data = Buffer.from(parsed.data, 'base64');
	if (iv.length !== 12 || tag.length !== 16) {
		throw new Error('invalid envelope parameters');
	}
	const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
	decipher.setAuthTag(tag);
	const plaintext = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
	const obj = JSON.parse(plaintext) as Record<string, unknown>;
	if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
		throw new Error('invalid payload');
	}
	const next: StoredSecrets = {};
	if (typeof obj.discordWebhookUrl === 'string' && obj.discordWebhookUrl) {
		next.discordWebhookUrl = obj.discordWebhookUrl;
	}
	if (typeof obj.telegramBotToken === 'string' && obj.telegramBotToken) {
		next.telegramBotToken = obj.telegramBotToken;
	}
	return next;
}

function encryptEnvelope(payload: StoredSecrets, key: Buffer): string {
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
	const plaintext = JSON.stringify(payload);
	const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
	const tag = cipher.getAuthTag();
	const envelope: EncryptedEnvelope = {
		v: 1,
		alg: 'aes-256-gcm',
		iv: iv.toString('base64'),
		tag: tag.toString('base64'),
		data: data.toString('base64')
	};
	return JSON.stringify(envelope, null, 2);
}

function ensureLoaded(): void {
	if (loaded) return;
	loaded = true;
	const file = credentialsFile();
	let raw: string;
	try {
		raw = fs.readFileSync(file, 'utf8');
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
			stored = {};
			credentialsUnreadable = false;
			return;
		}
		stored = {};
		credentialsUnreadable = true;
		bus.log('error', 'Failed to read credentials.enc; treating stored secrets as absent');
		return;
	}

	const key = resolveKeyForRead();
	if (!key) {
		stored = {};
		credentialsUnreadable = true;
		bus.log(
			'error',
			'Unable to decrypt credentials.enc (missing or invalid encryption key); treating stored secrets as absent'
		);
		return;
	}

	try {
		stored = decryptEnvelope(raw, key);
		credentialsUnreadable = false;
	} catch {
		stored = {};
		credentialsUnreadable = true;
		bus.log(
			'error',
			'Unable to decrypt credentials.enc with current key; treating stored secrets as absent'
		);
	}
}

export function isCredentialsUnreadable(): boolean {
	ensureLoaded();
	return credentialsUnreadable;
}

export function getResolvedDiscordWebhook(): { value: string | null; source: CredentialSource } {
	ensureLoaded();
	if (stored.discordWebhookUrl) {
		return { value: stored.discordWebhookUrl, source: 'stored' };
	}
	const envVal = config.notifications?.discordWebhookUrl?.trim() || '';
	if (envVal) {
		return { value: envVal, source: 'env' };
	}
	return { value: null, source: 'none' };
}

export function getResolvedTelegramBotToken(): { value: string | null; source: CredentialSource } {
	ensureLoaded();
	if (stored.telegramBotToken) {
		return { value: stored.telegramBotToken, source: 'stored' };
	}
	const envVal = config.notifications?.telegramBotToken?.trim() || '';
	if (envVal) {
		return { value: envVal, source: 'env' };
	}
	return { value: null, source: 'none' };
}

export interface SecretPatch {
	discordWebhookUrl?: string | null;
	telegramBotToken?: string | null;
}

export function updateSecrets(patch: SecretPatch): Promise<void> {
	ensureLoaded();
	const validatedDiscord =
		patch.discordWebhookUrl === undefined || patch.discordWebhookUrl === null
			? patch.discordWebhookUrl
			: validateDiscordWebhookUrl(patch.discordWebhookUrl);
	const validatedTelegram =
		patch.telegramBotToken === undefined || patch.telegramBotToken === null
			? patch.telegramBotToken
			: validateTelegramBotToken(patch.telegramBotToken);

	const run = async () => {
		const next: StoredSecrets = { ...stored };
		if (validatedDiscord === null) delete next.discordWebhookUrl;
		else if (validatedDiscord !== undefined) next.discordWebhookUrl = validatedDiscord;

		if (validatedTelegram === null) delete next.telegramBotToken;
		else if (validatedTelegram !== undefined) next.telegramBotToken = validatedTelegram;

		const key = await resolveKeyForWrite();
		const encoded = encryptEnvelope(next, key);
		await atomicWriteFile(credentialsFile(), encoded);
		stored = next;
		credentialsUnreadable = false;
	};

	const nextPromise = writeQueue.then(run, run);
	writeQueue = nextPromise.catch(() => {});
	return nextPromise;
}
