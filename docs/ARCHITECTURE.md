# Architecture

## Components

1. **NUT** (Network UPS Tools) on the host that owns the USB cable. NUT's
   `usbhid-ups` driver talks to the UPS; `upsd` exposes the data on TCP `3493`;
   `upsmon` watches status and runs notify hooks. Sentinel does **not** reimplement
   the UPS protocol — NUT is the data source.

2. **Sentinel server** (`server/`, SvelteKit + Node, `adapter-node`):
   - Polls `upsd` every few seconds via a small built-in NUT TCP client
     (`src/lib/server/nut.ts`) — no third-party NUT dependency.
   - Holds the latest snapshot + capabilities and pushes full state to browsers
     over **Server-Sent Events** (`/api/stream`).
   - Runs the **policy engine** that decides when to shut clients down.
   - Sends **Wake-on-LAN** magic packets and calls client **agents** to power
     machines on/off.
   - Persists registered clients + settings to a JSON file (`DATA_DIR`).

3. **Client agent** (`agent/`, Go, stdlib only): an authenticated `POST /shutdown`
   endpoint plus a periodic heartbeat to the server. One static binary, runs as a
   systemd service.

## Data flow

- **Monitoring:** poller → snapshot → SSE → browser. The browser is a thin view;
  all state lives on the server.
- **On-battery shutdown:** `upsmon` fires `NOTIFYCMD` (`sentinel-notify.sh`) on
  `ONBATT`/`LOWBATT`/`ONLINE`, which `POST`s to `/api/ups/event`, forcing an
  immediate poll + policy evaluation. The poller is the backstop, so shutdowns
  still work even if the hook isn't installed.
- **Policy:** on battery, a grace timer starts. Shutdown triggers when **any** of:
  grace elapsed, `LB` reported, charge ≤ threshold, or runtime ≤ threshold.
  Enabled clients are shut down in ascending `shutdownOrder` with a per-client
  delay (Sentinel's equivalent of NUT's HOSTSYNC ordering). Optionally the host
  shuts itself down last (`SELF_SHUTDOWN_CMD`), though leaving that to `upsmon` is
  recommended.

## Why agents instead of NUT secondaries?

NUT can natively shut down networked machines (primary/secondary `upsmon`). We use
a custom agent instead because:

- **Cross-platform & simple:** one small binary; no NUT install/config on every
  client. (NUT secondaries are Linux/BSD-centric; Windows support is weak.)
- **Dashboard-triggered actions:** NUT only shuts down on *power state*. Sentinel
  also needs on-demand "turn this one machine off (or on) now" from the UI — which
  the agent + Wake-on-LAN provide.
- **Richer status:** the agent heartbeat tells us the machine is actually up and
  reachable for shutdown, not just pingable.

NUT's native secondary model remains a perfectly good option for all-Linux fleets;
nothing here prevents you from using it alongside Sentinel for the shutdown path.

## Security model

- **Dashboard:** optional password (`SENTINEL_PASSWORD`) → in-memory session
  cookie. When unset, the dashboard is open (homelab default).
- **Machine-to-machine endpoints** (`/api/ups/event`, `/api/clients/heartbeat`):
  bearer token. The NUT hook uses `SENTINEL_API_TOKEN`; heartbeats use the
  per-client agent token.
- **Agent shutdown:** per-machine bearer token, verified by the agent.
- **Wake-on-LAN:** unauthenticated by protocol; worst case is an unwanted power-on.

## Real-time choice

Status is one-way server→browser, so **SSE** is used rather than WebSockets:
plain HTTP, auto-reconnect, trivial client. Control actions are ordinary POSTs.
