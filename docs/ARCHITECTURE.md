# Architecture

## Components

1. **NUT (Network UPS Tools)** on the host connected to the UPS USB cable. `usbhid-ups` talks to the UPS, `upsd` serves variables and commands on TCP port `3493`, and `upsmon` monitors power state and executes notify hooks. Sentinel reads from NUT rather than reimplementing UPS hardware protocols.
2. **Sentinel server** (`server/`, SvelteKit + Node.js with `@sveltejs/adapter-node`):
   - Polls `upsd` on a non-overlapping schedule using a built-in NUT TCP client (`src/lib/server/nut.ts`). Overlapping `pollNow()` calls coalesce into one follow-up poll.
   - Holds the latest UPS snapshot and capabilities, pushing redacted state snapshots to browsers over Server-Sent Events (`/api/stream`).
   - Runs the policy engine (`src/lib/server/policy.ts`) that orchestrates ordered client shutdowns on battery.
   - Sends Wake-on-LAN magic packets (`src/lib/server/wol.ts`) and calls client agents over HTTP (`src/lib/server/clients.ts`).
   - Persists clients and settings atomically (`0o600`, fsync + rename) to `DATA_DIR/sentinel.json` (`src/lib/server/store.ts`).
   - Sends alert notifications to Discord webhooks and the Telegram Bot API (`src/lib/server/notifications.ts`) with AES-256-GCM encrypted credential storage in `DATA_DIR/credentials.enc` (`src/lib/server/secrets.ts`).
3. **Client agent** (`agent/`, Go, stdlib only): exposes `POST /shutdown` (bearer-authenticated) and `GET /status` (for manual Ping), and posts periodic heartbeats to the Sentinel server. Builds as a single static binary for `amd64`, `arm64`, and `armv7`.

## Data flow

- **Monitoring.** Poller fetches NUT vars, updates client reachability, evaluates policy, and publishes state over SSE. The browser renders server state.
- **On-battery shutdown.** `upsmon` invokes `NOTIFYCMD` (`/etc/nut/sentinel-notify.sh`) on `ONBATT`, `LOWBATT`, and `ONLINE` events. The hook posts to `/api/ups/event`, which triggers an immediate poll and policy evaluation. The regular poller remains the backstop if the hook is not installed.
- **Policy and power-return abort.** When `OB` is reported, `onBatterySince` starts. Shutdown triggers when any enabled condition matches: grace period elapsed, `LB` reported, battery charge at or below `chargeThresholdPct`, or battery runtime at or below `runtimeThresholdSec`. Enabled clients shut down in ascending `shutdownOrder` with per-client `shutdownDelaySec` pauses. If the UPS explicitly returns to line power (`OL`, not `OB`) during a delay, Sentinel aborts the remaining client shutdowns and skips `SELF_SHUTDOWN_CMD`. If the UPS is reachable but reports an indeterminate status (neither `OL` nor `OB`), `onBatterySince` is preserved instead of resetting.
- **Client reachability.** Heartbeats mark a client `online` and `reachable`. When no fresh heartbeat exists and the client has an IP, the poller runs a TCP probe on `agentPort`. Once a client has been seen or probed unreachable, it reports `offline`; unprobed or IP-less clients remain `unknown`. Users can also click **Ping** in the dashboard to call the agent's unauthenticated `GET /status` endpoint on demand.
- **Alert notifications.** On every poll and NUT event hook, the notification engine tracks UPS state transitions (power loss, low battery, faults and comms loss, shutdowns, and restoration) with deduplication, 2-poll comms-loss hysteresis, and 60-second fault cooldowns. Live alerts deliver asynchronously with one bounded retry on HTTP `429`, `5xx`, or network failures. Before running `SELF_SHUTDOWN_CMD`, the policy engine awaits the shutdown-complete alert up to a 5-second timeout so the notice leaves the host before poweroff.

## Why agents instead of NUT secondaries

NUT supports native primary/secondary `upsmon` shutdowns. Sentinel uses a small HTTP agent instead for three reasons:

- **Simple client footprint.** One static Go binary with no NUT install or configuration on every client.
- **On-demand power actions.** NUT only acts on power transitions. Sentinel also supports manual per-machine Shutdown, Ping, and Wake-on-LAN from the dashboard.
- **Explicit reachability.** Heartbeats and `GET /status` confirm the shutdown agent itself is running, not just that the host responds to ICMP.

NUT secondaries still work alongside Sentinel if you prefer native NUT shutdown on Linux hosts.

## Security model

- **Dashboard sessions.** Optional `SENTINEL_PASSWORD` enables session auth. Sessions are stored in memory with a 30-day TTL and a 1000-session cap (oldest sessions are evicted first). `COOKIE_SECURE` defaults to `false` for plain-HTTP LAN deployments and should be set to `true` behind HTTPS.
- **Login rate limiting.** `POST /api/auth/login` allows 10 failed attempts per 60 seconds per client IP (tracking up to 1024 keys) before returning HTTP `429`. A successful login clears recorded failures for that IP.
- **Secret redaction.** `agentToken` is stored on disk in `sentinel.json` (`0o600`), never returned in `/api/state`, `/api/stream`, or `/api/clients` responses. Clients receive a `hasAgentToken` boolean instead, and `PATCH /api/clients/:id` preserves the stored token when `agentToken` is omitted or empty.
- **Encrypted alert credentials.** Discord webhook URLs and Telegram bot tokens saved in the UI are encrypted with AES-256-GCM into `DATA_DIR/credentials.enc` (`0o600`), separate from `sentinel.json`. The key comes from `SENTINEL_SECRET_KEY` (64-hex direct key or scrypt-derived passphrase) or a lazily generated `0o600` `DATA_DIR/.secret-key`. Stored secrets take precedence over `DISCORD_WEBHOOK_URL` and `TELEGRAM_BOT_TOKEN` env fallbacks. Webhook URLs are validated against official HTTPS Discord hosts to prevent SSRF, Telegram URLs are built server-side with HTML escaping, and neither secret appears in API responses, SSE state, logs, or error messages.
- **NUT event hook (`/api/ups/event`).** Authenticated with `Authorization: Bearer <SENTINEL_API_TOKEN>` using constant-time comparison. `sentinel-notify.sh` passes headers to `curl` via `--config -` on stdin so the token does not appear in process arguments.
- **Agent heartbeat (`/api/clients/heartbeat`).** Authenticated per client by matching the `token` field in the JSON request body against the registered client's `agentToken` (not a `Bearer` header), using constant-time comparison.
- **Agent endpoints.** `POST /shutdown` requires `Authorization: Bearer <AGENT_TOKEN>` (case-insensitive scheme, constant-time compare). `GET /status` is intentionally unauthenticated for manual Ping checks and returns only status, version, and hostname.
- **HTTP security headers.** Responses from the server include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: same-origin`.
- **Web Push SSRF and secret redaction.** Web Push delivery (`src/lib/server/webpush.ts`) implements RFC 8291 (`aes128gcm`), RFC 8292 (VAPID ES256 JWT), and RFC 8030 with Node built-in `node:crypto` and `fetch`. Push endpoints must use `https:`, carry no credentials, stay within 2048 characters, and avoid `localhost`, `.local`, `.internal`, and private, loopback, link-local, or mapped IPv4/IPv6 ranges. Requests disable HTTP redirects (`redirect: 'error'`) and enforce a 10-second timeout. VAPID private keys, raw subscription endpoints, and subscription encryption keys remain in `sentinel.json` (`0600`) and never appear in API or SSE responses; clients receive only `endpointHost` and a SHA-256 `endpointHash`.
- **PWA asset allowlist.** `/manifest.webmanifest`, `/sw.js`, and `/icons/*` bypass session redirects so unauthenticated iOS Home Screen fetches succeed, while all `/api/push/*` endpoints require a valid dashboard session.
- **Wake-on-LAN.** Unauthenticated by protocol; the worst case is an unwanted power-on.

## Real-time transport

Status updates flow one way from server to browser, so Sentinel uses Server-Sent Events (`/api/stream` with `X-Accel-Buffering: no`) rather than WebSockets. Control actions use standard JSON `POST`, `PATCH`, and `DELETE` requests.
