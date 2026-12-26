# ups-sentinel-server

SvelteKit and TypeScript server for [UPS Sentinel](../README.md). It polls NUT over TCP, evaluates the auto-shutdown policy, pushes state updates to browsers over SSE, sends Wake-on-LAN magic packets, and calls client agents over HTTP.

## Requirements

- Node.js 24 LTS (or 22.12+), enforced via `engine-strict=true` in `.npmrc`.
- pnpm 10.26.1 (`packageManager` in `package.json`).

## Scripts

```bash
pnpm install --frozen-lockfile
pnpm dev            # start Vite dev server
pnpm dev:demo       # start Vite dev server in browser-simulated demo mode
pnpm check          # svelte-kit sync + svelte-check type check
pnpm lint           # run ESLint
pnpm format:check   # check Prettier formatting
pnpm test           # run Vitest server and UI test suites
pnpm test:coverage  # run Vitest suites with v8 coverage (80% threshold)
pnpm build          # build production bundle with @sveltejs/adapter-node
pnpm build:demo     # build static demo bundle into build-demo/ with @sveltejs/adapter-static
pnpm start          # run node build
```

The public demo is hosted at [ups-sentinel-demo.hamzaalsarakbi.com](https://ups-sentinel-demo.hamzaalsarakbi.com) via Cloudflare Workers (`../deploy/cloudflare/wrangler.jsonc`) and published from GitHub Actions on pushes to `main` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Layout

| Path                          | Role                                                                                                  |
| ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/hooks.server.ts`         | Session auth guard, redirects, and HTTP security headers                                              |
| `src/lib/types.ts`            | Shared types (`UpsSnapshot`, `Client`, `PublicClient`, `Settings`, `SentinelState`)                   |
| `src/lib/ui.ts`               | Pure frontend formatting, badge, redirect, client payload, and clipboard helpers                      |
| `src/lib/server/config.ts`    | Environment variable parsing and bounds validation                                                    |
| `src/lib/server/auth.ts`      | Constant-time comparisons, 30-day session store (1000 cap), login rate limiter, NUT hook bearer check |
| `src/lib/server/http.ts`      | Strict and best-effort JSON object request body readers                                               |
| `src/lib/server/nut.ts`       | Built-in NUT TCP client (`LIST VAR/CMD/RW/UPS`, `GET DESC/TYPE`, `INSTCMD`, `SET VAR`)                |
| `src/lib/server/store.ts`     | Validated client/settings store with atomic `0o600` persistence to `DATA_DIR/sentinel.json`           |
| `src/lib/server/clients.ts`   | Heartbeat tracking, TCP reachability fallback, Wake-on-LAN, HTTP Ping and shutdown                    |
| `src/lib/server/wol.ts`       | MAC validation and UDP magic packet sender                                                            |
| `src/lib/server/policy.ts`    | On-battery grace timer, threshold triggers, ordered shutdown sequence with power-restore abort        |
| `src/lib/server/webpush.ts`   | Zero-dependency RFC 8291 (`aes128gcm`), RFC 8292 (VAPID ES256), and RFC 8030 Web Push sender          |
| `src/lib/server/push.ts`      | VAPID lifecycle, subscription delivery/pruning, UPS and policy alert state machine                    |
| `src/lib/push-client.ts`      | Browser/iOS environment detection, VAPID key encoding, and subscription payload helpers               |
| `src/lib/server/ups.ts`       | Single-flight NUT poller, capability cache, redacted state publisher, control entrypoints             |
| `src/lib/server/events.ts`    | In-process event bus and ring-buffered activity log                                                   |
| `src/lib/server/bootstrap.ts` | One-time poller startup guard                                                                         |
| `src/routes/`                 | Dashboard UI (`+page.svelte`), login page (`/login`), and REST/SSE endpoints (`/api/*`)               |

## API endpoints

| Method & path                        | Auth                                 | Purpose                                                               |
| ------------------------------------ | ------------------------------------ | --------------------------------------------------------------------- |
| `POST /api/auth/login`               | Public (rate-limited)                | Validate `SENTINEL_PASSWORD` and set `sentinel_session` cookie        |
| `POST /api/auth/logout`              | Session                              | Invalidate session and clear cookie                                   |
| `GET /api/state`                     | Session                              | Current redacted `SentinelState` snapshot                             |
| `GET /api/stream`                    | Session                              | SSE stream of `state` events                                          |
| `GET / PATCH /api/settings`          | Session                              | Read or update auto-shutdown policy settings                          |
| `GET / POST /api/clients`            | Session                              | List or register clients (`agentToken` redacted in responses)         |
| `PATCH / DELETE /api/clients/:id`    | Session                              | Update or delete a client (blank `agentToken` preserves stored token) |
| `POST /api/clients/:id/ping`         | Session                              | Active `GET /status` check against the client agent                   |
| `POST /api/clients/:id/wake`         | Session                              | Send Wake-on-LAN magic packet                                         |
| `POST /api/clients/:id/shutdown`     | Session                              | Trigger `POST /shutdown` on the client agent                          |
| `POST /api/clients/heartbeat`        | Per-client `agentToken` in JSON body | Record agent heartbeat and version                                    |
| `POST /api/ups/control`              | Session                              | Run an advertised `INSTCMD` or set an advertised RW variable          |
| `POST /api/ups/event`                | `SENTINEL_API_TOKEN` bearer header   | NUT `upsmon` hook ingress that triggers an immediate poll             |
| `GET /api/push/config`               | Session                              | Ensure VAPID keys exist and return public push state                  |
| `POST /api/push/subscribe`           | Session                              | Validate and upsert a browser push subscription (50-device cap)       |
| `POST /api/push/unsubscribe`         | Session                              | Remove a push subscription by endpoint                                |
| `DELETE /api/push/subscriptions/:id` | Session                              | Remove a push subscription by ID                                      |
| `POST /api/push/test`                | Session                              | Send a test push notification to one subscription or all              |

## Environment variables

See [`../deploy/sentinel.env.example`](../deploy/sentinel.env.example) for defaults and notes:

- NUT: `NUT_HOST`, `NUT_PORT`, `NUT_UPS`, `NUT_USER`, `NUT_PASS`
- Server: `PORT`, `HOST`, `DATA_DIR`, `POLL_INTERVAL_MS`, `HEARTBEAT_TIMEOUT_MS`
- Security: `SENTINEL_PASSWORD`, `SENTINEL_API_TOKEN`, `COOKIE_SECURE`
- Web Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
- Host shutdown: `SELF_SHUTDOWN_CMD`
