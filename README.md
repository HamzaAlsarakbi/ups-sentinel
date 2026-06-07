# 🔋 UPS Sentinel

Self-hosted UPS monitoring **and** client power orchestration. Sentinel watches a
USB-connected UPS via [NUT](https://networkupstools.org/), and when the power goes
out it gracefully shuts down the other machines running off that UPS to preserve
the battery. A web dashboard shows live UPS status, lets you control the UPS over
USB, and lets you power your machines **on** (Wake-on-LAN) and **off** (a small
agent) on demand.

> Built for a CyberPower **CP1500PFCLCDa** (USB `0764:0601`) on a Linux host, but
> works with any [NUT-supported UPS](https://networkupstools.org/stable-hcl.html).

## Status & notes

- **Hardware:** the unit this was built and tested against reports itself as
  **CP1500PFCLCDa** (`0764:0601`) — its `usb.ids` label is "PR1500LCDRT2U". Its
  control surface was probed live; see [`docs/HARDWARE.md`](docs/HARDWARE.md). If
  you connect a different model, the dashboard auto-adapts: it only shows controls
  that model actually reports via `upscmd -l` / `upsrw -l`.
- **⚠ `load.off` cuts power to the entire UPS** (this model has a single load
  bank, no switchable outlet groups), so it's guarded behind a confirmation.
- **Verified working:** server type-checks + builds clean; the Go agent vets and
  cross-compiles (amd64/arm64); the full agent↔server path (heartbeat → online,
  server-triggered shutdown, token rejection) was integration-tested.
- **Not yet done:** the live deployment on the UPS host itself (installing NUT on
  the host needs interactive `sudo`). See [Deploying on the UPS host](#deploying-on-the-ups-host)
  below and [`docs/SETUP.md`](docs/SETUP.md).

## Features

- **Live UPS dashboard** — battery %, runtime, load/watts, input/output voltage,
  status (on line / on battery / low battery), pushed in real time over SSE.
- **Automatic shutdown on battery** — configurable policy: grace period, trigger
  on low-battery, charge-% threshold, runtime threshold. Clients are shut down in
  a defined **order with per-machine delays**.
- **UPS control over USB** — beeper mute/disable, battery self-test (quick/deep),
  settable low-battery thresholds and shutdown/start delays, and (guarded) master
  load on/off. Only the controls your specific UPS actually supports are shown.
- **Machine management** — manually register machines; **wake** them with
  Wake-on-LAN magic packets and **shut them down** via an authenticated agent.
- **Live machine status** — agents send heartbeats; agentless machines fall back
  to a TCP reachability probe.
- **Optional dashboard password** and **token-authenticated** machine endpoints.

## Architecture

```
                          ┌─────────────────────────── host: golem ───────────────────────────┐
   USB (CP1500PFCLCDa)    │                                                                     │
   ──────────────────────┼──▶ NUT (usbhid-ups + upsd:3493)                                     │
                          │        │  ▲                                                          │
                          │  status│  │ upsmon NOTIFYCMD (ONBATT/LOWBATT/ONLINE)                 │
                          │        ▼  │                                                          │
                          │   ┌────────────────────┐   SSE    ┌──────────────┐                  │
                          │   │  Sentinel server   │─────────▶│   browser    │ dashboard        │
                          │   │  (SvelteKit/Node)  │◀─────────│              │                  │
                          │   └────────────────────┘  actions └──────────────┘                  │
                          └───────│──────────────────────────│──────────────────────────────────┘
                       WoL magic  │                          │ HTTP + bearer token
                       packet ────▼──────────┐               ▼
                              ┌───────────────┴───┐   ┌───────────────────┐
                              │  client machine   │   │  client machine   │  ...
                              │  (BIOS WoL)       │   │  ups-sentinel-    │
                              │                   │   │  agent (shutdown  │
                              │                   │   │  + heartbeat)     │
                              └───────────────────┘   └───────────────────┘
```

NUT owns the hard part (the UPS driver/protocol). Sentinel reads from it, drives a
dashboard, and orchestrates cross-machine power actions — including the things NUT
alone can't do, like a dashboard-triggered "turn this one machine on/off now".

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design and the
rationale (why agents instead of NUT secondaries, etc.).

## Repository layout

| Path | What |
|------|------|
| `server/` | SvelteKit + TypeScript dashboard and API (runs on the UPS host) |
| `agent/`  | Tiny Go agent for client machines (shutdown endpoint + heartbeat) |
| `deploy/` | Docker Compose, systemd units, NUT config samples, the upsmon hook |
| `docs/`   | Architecture, hardware notes, and the full setup guide |

## Quick start

### 1. Set up NUT on the UPS host

```bash
sudo apt install nut                      # Debian/Ubuntu
# Copy and edit the samples in deploy/nut/ into /etc/nut/, then:
sudo upsdrvctl start
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower                           # confirm you see live values
```

Full, copy-pasteable steps are in [`docs/SETUP.md`](docs/SETUP.md).

### 2. Run the Sentinel server (Docker)

```bash
cd deploy
cp sentinel.env.example sentinel.env      # edit NUT_*, set SENTINEL_API_TOKEN
docker compose up -d --build
# dashboard on http://<host>:3000
```

Or without Docker: `cd server && pnpm install && pnpm build && node build`
(see the systemd unit in `deploy/systemd/`).

### 3. Install the agent on each client machine

```bash
sudo ./deploy/agent-install.sh            # builds + installs the systemd service
sudoedit /etc/ups-sentinel-agent.env      # set AGENT_TOKEN + AGENT_SERVER
sudo systemctl enable --now ups-sentinel-agent
```

Then add the machine in the dashboard (same token), copy its id into `AGENT_ID`,
and restart the agent. Power-on via Wake-on-LAN needs WoL enabled in the client's
BIOS/UEFI.

## Deploying on the UPS host

This is the go-live checklist for the host with the UPS cable (the only step that
needs interactive `sudo`):

```bash
# 1. Install NUT and wire it up to the UPS
sudo apt install nut
sudo cp deploy/nut/ups.conf.sample    /etc/nut/ups.conf
sudo cp deploy/nut/nut.conf.sample    /etc/nut/nut.conf
sudo cp deploy/nut/upsd.conf.sample   /etc/nut/upsd.conf
sudo cp deploy/nut/upsd.users.sample  /etc/nut/upsd.users   # then CHANGE passwords
sudo cp deploy/nut/upsmon.conf.sample /etc/nut/upsmon.conf  # set the upsmon password
sudo cp deploy/nut/sentinel-notify.sh /etc/nut/ && sudo chmod +x /etc/nut/sentinel-notify.sh
sudo chown root:nut /etc/nut/upsd.users && sudo chmod 640 /etc/nut/upsd.users
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower            # confirm live values

# 2. Tell the NUT hook where Sentinel is
printf 'SENTINEL_URL=http://127.0.0.1:3000\nSENTINEL_API_TOKEN=<token>\n' \
  | sudo tee /etc/nut/sentinel-notify.env

# 3. Bring up the server (host networking lets it reach NUT + send WoL + reach agents)
cd deploy && cp sentinel.env.example sentinel.env   # set NUT_UPS/NUT_USER/NUT_PASS + SENTINEL_API_TOKEN
docker compose up -d --build
```

> The probed CyberPower **CP1500PFCLCDa** works as the `nut` user on a host
> install (the packaged udev rules grant USB access) — `user = root` is only
> needed inside containers. Details and the probe transcript are in
> [`docs/HARDWARE.md`](docs/HARDWARE.md); the full walkthrough is in
> [`docs/SETUP.md`](docs/SETUP.md).

## Configuration

Server env vars (see `deploy/sentinel.env.example`): `NUT_HOST`, `NUT_PORT`,
`NUT_UPS`, `NUT_USER`, `NUT_PASS`, `PORT`, `DATA_DIR`, `POLL_INTERVAL_MS`,
`SENTINEL_PASSWORD`, `SENTINEL_API_TOKEN`, `SELF_SHUTDOWN_CMD`.

Agent env vars (see `deploy/agent-env.example`): `AGENT_LISTEN`, `AGENT_TOKEN`,
`AGENT_SERVER`, `AGENT_ID`, `AGENT_SHUTDOWN_CMD`, `AGENT_HEARTBEAT`.

## Security notes

- The shutdown endpoint on each agent requires a per-machine bearer token. Keep
  agents on a trusted LAN; don't expose them to the internet.
- Wake-on-LAN has no authentication by design — the worst case is an unwanted
  power-on. WoL only works within one broadcast domain unless your routers forward
  directed broadcasts (set a per-machine broadcast address for cross-subnet).
- Set `SENTINEL_PASSWORD` to gate the dashboard and `SENTINEL_API_TOKEN` for the
  NUT hook + heartbeat endpoints.

## License

MIT — see [LICENSE](LICENSE).
