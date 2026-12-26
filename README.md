# UPS Sentinel

Self-hosted UPS monitoring and client power orchestration. Sentinel watches a USB-connected UPS via [NUT](https://networkupstools.org/), and when line power fails it gracefully shuts down the other machines running off that UPS to preserve the battery. A web dashboard shows live UPS metrics, lets you control the UPS over USB, and lets you power your machines on (Wake-on-LAN) and off (a small Go agent) on demand.

> Built for a CyberPower **CP1500PFCLCDa** (USB `0764:0601`) on a Linux host, and compatible with any [NUT-supported UPS](https://networkupstools.org/stable-hcl.html).

## Live interactive demo

Try the dashboard in your browser at [ups-sentinel-demo.hamzaalsarakbi.com](https://ups-sentinel-demo.hamzaalsarakbi.com). It runs the real SvelteKit UI against an in-browser simulation of a CyberPower `CP1500PFCLCDa` and four homelab clients (all changes stay local to your browser tab).

To run or build the demo locally from `server/`:

```bash
pnpm dev:demo     # live dev server with the simulated UPS and fleet
pnpm build:demo   # static build into server/build-demo/ for Cloudflare Workers
```

GitHub Actions automatically deploys pushes on `main` to Cloudflare Workers using `deploy/cloudflare/wrangler.jsonc` and the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

## Status and notes

- **Hardware.** The unit tested during development reports itself as `CP1500PFCLCDa` (`0764:0601`), labeled "PR1500LCDRT2U" in `usb.ids`. Its capabilities were probed live; see [`docs/HARDWARE.md`](docs/HARDWARE.md). For other models, the dashboard adapts to what `upscmd -l` and `upsrw -l` report.
- **Master load warning.** `load.off` cuts power to the entire UPS on single-bank models like the CP1500PFCLCDa, so the dashboard requires confirmation before sending it.
- **Verified checks.** The server type-checks (`pnpm check`), passes its unit test suite with coverage (`pnpm test:coverage`), and builds cleanly (`pnpm build`). The Go agent passes `go vet`, `go test -race`, and static `CGO_ENABLED=0` cross-compiles for `linux/amd64`, `linux/arm64`, and `linux/arm` (`GOARM=7`).
- **Raspberry Pi support.** CI publishes multi-arch server container images for `linux/amd64` and `linux/arm64` (64-bit Raspberry Pi OS). The Go agent builds statically for `amd64`, `arm64`, and 32-bit `armv7` Raspberry Pi hosts. Because Raspberry Pi boards lack hardware Wake-on-LAN, clients can be registered with an IP address and an empty MAC address.

## Features

- **Live UPS dashboard.** Battery charge, runtime left, load and estimated watts, input/output/battery voltage, and status (`OL`, `OB`, `LB`), pushed over Server-Sent Events (SSE).
- **Automatic shutdown on battery.** Configurable grace period, low-battery trigger, charge-percent threshold, and runtime threshold. Enabled clients shut down in ascending order with per-machine delays. If line power (`OL`) returns during an inter-client delay, Sentinel aborts remaining shutdowns and skips `SELF_SHUTDOWN_CMD`.
- **UPS control over USB.** Beeper mute/disable/enable, quick and deep battery self-tests, settable low-battery thresholds and shutdown/start delays, and guarded master load on/off.
- **Machine management.** Register machines with MAC and/or IP, reveal and copy a machine's Agent ID from the Edit dialog, test live connectivity with the manual **Ping** button (`GET /status`), wake machines with Wake-on-LAN, and shut them down via the authenticated agent.
- **Live machine status.** Agents send periodic heartbeats; machines without heartbeats fall back to TCP reachability probes against the agent port.
- **Native browser and iOS Web Push notifications.** PWA support with Home Screen installation for iOS 16.4+ Safari and Chrome, Android Chrome, and desktop browsers. Uses Node built-in `node:crypto` and `fetch` for RFC 8291/8292/8030 delivery with per-event alert toggles and automatic pruning of expired subscriptions.
- **Alert notifications.** Discord webhook and Telegram Bot API alerts for power loss, low battery, faults and comms loss, shutdown sequences, and power restoration, with AES-256-GCM encrypted credential storage (`credentials.enc`), environment variable fallbacks, and inline test-alert controls.
- **Security controls.** Optional password-protected dashboard with 30-day sessions and per-IP login rate limiting, redacted `agentToken` storage in API/SSE responses, bearer token auth on the NUT event hook, and per-client tokens for heartbeats and shutdowns.

## Architecture

```
                          +--------------------------- host: golem ---------------------------+
   USB (CP1500PFCLCDa)    |                                                                   |
   -----------------------+--> NUT (usbhid-ups + upsd:3493)                                   |
                          |        |  ^                                                       |
                          |  status|  | upsmon NOTIFYCMD (ONBATT/LOWBATT/ONLINE)              |
                          |        v  |                                                       |
                          |   +--------------------+   SSE    +--------------+                |
                          |   |  Sentinel server   |--------->|   browser    | dashboard      |
                          |   |  (SvelteKit/Node)  |<---------|              |                |
                          |   +--------------------+  actions +--------------+                |
                          +-------|--------------------------|--------------------------------+
                       WoL magic  |                          | HTTP (shutdown / ping / heartbeat)
                       packet ----v----------+               v
                              +--------------+----+   +-------------------+
                              |  client machine   |   |  client machine   |  ...
                              |  (BIOS WoL)       |   |  ups-sentinel-    |
                              |                   |   |  agent (shutdown  |
                              |                   |   |  + heartbeat)     |
                              +-------------------+   +-------------------+
```

NUT handles the UPS driver and USB protocol. Sentinel polls NUT, serves the dashboard, and coordinates cross-machine power actions.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design and security details.

## Repository layout

| Path | Contents |
|------|----------|
| `server/` | SvelteKit and TypeScript dashboard and API (runs on the UPS host) |
| `agent/` | Go client daemon (authenticated shutdown, heartbeat, and `/status` endpoint) |
| `deploy/` | Docker Compose files, systemd units, NUT config samples, and the upsmon notify hook |
| `docs/` | Architecture, hardware probe notes, and full setup guide |

## Quick start

### 1. Set up NUT on the UPS host

```bash
sudo apt install nut curl                 # Debian / Ubuntu / Raspberry Pi OS
# Copy and edit the samples in deploy/nut/ into /etc/nut/, then:
sudo upsdrvctl start
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower                           # confirm live values
```

Full copy-pasteable steps are in [`docs/SETUP.md`](docs/SETUP.md).

### 2. Run the Sentinel server (Docker)

```bash
cd deploy
cp sentinel.env.example sentinel.env      # edit NUT_*, set SENTINEL_API_TOKEN
docker compose pull && docker compose up -d
# dashboard on http://<host>:3000
```

To build locally instead of pulling the GHCR image, include the build override file:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Or without Docker (Node.js 24 LTS or 22.12+): `cd server && pnpm install --frozen-lockfile && pnpm build && pnpm prune --prod && node build` (see `deploy/systemd/ups-sentinel-server.service`).

### 3. Install the agent on each client machine

```bash
sudo ./deploy/agent-install.sh            # builds static binary + installs systemd service
sudoedit /etc/ups-sentinel-agent.env      # set AGENT_TOKEN + AGENT_SERVER
sudo systemctl enable --now ups-sentinel-agent
```

Add the machine in the dashboard with the same token, re-open it in **Edit** to reveal and copy its **Agent ID** into `AGENT_ID`, and restart `ups-sentinel-agent`. Use the **Ping** button in the dashboard to confirm reachability immediately. Power-on via Wake-on-LAN requires WoL enabled in the client's BIOS/UEFI (omit MAC for Raspberry Pi clients without WoL).

## Deploying on the UPS host

```bash
# 1. Install NUT and curl, then wire up the UPS
sudo apt install nut curl
sudo cp deploy/nut/ups.conf.sample    /etc/nut/ups.conf
sudo cp deploy/nut/nut.conf.sample    /etc/nut/nut.conf
sudo cp deploy/nut/upsd.conf.sample   /etc/nut/upsd.conf
sudo cp deploy/nut/upsd.users.sample  /etc/nut/upsd.users   # change passwords
sudo cp deploy/nut/upsmon.conf.sample /etc/nut/upsmon.conf  # set upsmon password
sudo cp deploy/nut/sentinel-notify.sh /etc/nut/ && sudo chmod 755 /etc/nut/sentinel-notify.sh
sudo chown root:nut /etc/nut/upsd.users /etc/nut/upsmon.conf
sudo chmod 640 /etc/nut/upsd.users /etc/nut/upsmon.conf
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower            # confirm live values

# 2. Configure the NUT notify hook
printf 'SENTINEL_URL=http://127.0.0.1:3000\nSENTINEL_API_TOKEN=<token>\n' \
  | sudo tee /etc/nut/sentinel-notify.env >/dev/null
sudo chown root:nut /etc/nut/sentinel-notify.env
sudo chmod 640 /etc/nut/sentinel-notify.env

# 3. Start the server (host networking reaches NUT, sends WoL, and talks to agents)
cd deploy && cp sentinel.env.example sentinel.env   # set NUT_*, SENTINEL_API_TOKEN
docker compose pull && docker compose up -d
```

> On Ubuntu 24.04, Debian, and Raspberry Pi OS, `apt install nut` ships udev rules that grant the `nut` user USB access. `user = root` is only needed inside a NUT container. See [`docs/HARDWARE.md`](docs/HARDWARE.md) and [`docs/SETUP.md`](docs/SETUP.md).

## Configuration

Server env vars (see [`deploy/sentinel.env.example`](deploy/sentinel.env.example)): `NUT_HOST`, `NUT_PORT`, `NUT_UPS`, `NUT_USER`, `NUT_PASS`, `PORT`, `HOST`, `DATA_DIR`, `POLL_INTERVAL_MS`, `HEARTBEAT_TIMEOUT_MS`, `SENTINEL_API_TOKEN`, `COOKIE_SECURE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `SELF_SHUTDOWN_CMD`, `SENTINEL_SECRET_KEY`, `DISCORD_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.

Agent env vars (see [`deploy/agent-env.example`](deploy/agent-env.example)): `AGENT_LISTEN`, `AGENT_TOKEN`, `AGENT_SERVER`, `AGENT_ID`, `AGENT_SHUTDOWN_CMD`, `AGENT_HEARTBEAT`, `AGENT_DRY_RUN`.

## Security notes

- Each agent's `POST /shutdown` endpoint requires its per-machine `AGENT_TOKEN` in `Authorization: Bearer <token>`. Keep agents on a trusted LAN and do not expose them to the internet.
- `SENTINEL_API_TOKEN` protects the NUT event hook (`POST /api/ups/event`) only. Client heartbeats (`POST /api/clients/heartbeat`) authenticate with each machine's per-client `AGENT_TOKEN` in the JSON body.
- Wake-on-LAN has no authentication by protocol; the worst case is an unwanted power-on. WoL operates within one broadcast domain unless routers forward directed broadcasts (configure a per-machine `broadcastAddr` for cross-subnet wakeups).
- Set `SENTINEL_PASSWORD` to require login on the dashboard. Leave `COOKIE_SECURE` unset/false on plain-HTTP LANs, and set `COOKIE_SECURE=true` behind HTTPS.

## License

MIT. See [LICENSE](LICENSE).
