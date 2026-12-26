# Setup guide

This guide walks through a complete deployment: NUT on the UPS host, the Sentinel server, and the Go agent on each client machine.

## Prerequisites

- A Linux host connected to the UPS over USB (Ubuntu, Debian, or Raspberry Pi OS).
- `nut` and `curl` on the UPS host (`curl` is required by `sentinel-notify.sh`).
- Docker (recommended) or Node.js 24 LTS (or 22.12+, enforced by `engine-strict=true`) with pnpm 10.26.1 for the server.
- Client machines on the same LAN. Enable Wake-on-LAN in BIOS/UEFI if you want power-on support.

## Raspberry Pi compatibility

- **Sentinel server on a Raspberry Pi.** Requires a 64-bit OS (`linux/arm64`, e.g. Raspberry Pi OS 64-bit on Pi 3/4/5). CI publishes a multi-arch GHCR image for `linux/amd64` and `linux/arm64`. The Compose file enables `json-file` log rotation (`10m` x 3 files) to protect SD cards.
- **Client agent on a Raspberry Pi.** Both 64-bit (`arm64`) and 32-bit (`armv7`) Raspberry Pi OS are supported via static `CGO_ENABLED=0` binaries.
- **No hardware Wake-on-LAN on Pi.** Raspberry Pi boards do not support hardware WoL. Leave the MAC address blank and fill in only the IP address when registering a Pi in the dashboard.

## 1. NUT on the UPS host

```bash
sudo apt install nut curl     # Debian / Ubuntu / Raspberry Pi OS
```

Confirm the UPS is detected and inspect its USB ID:

```bash
lsusb | grep -i cyber
sudo nut-scanner -U           # suggests a ups.conf stanza
```

Copy the samples from `deploy/nut/` into `/etc/nut/` and set permissions:

```bash
sudo cp deploy/nut/ups.conf.sample        /etc/nut/ups.conf
sudo cp deploy/nut/nut.conf.sample        /etc/nut/nut.conf
sudo cp deploy/nut/upsd.conf.sample       /etc/nut/upsd.conf
sudo cp deploy/nut/upsd.users.sample      /etc/nut/upsd.users
sudo cp deploy/nut/upsmon.conf.sample     /etc/nut/upsmon.conf
sudo cp deploy/nut/sentinel-notify.sh     /etc/nut/sentinel-notify.sh
sudo chmod 755 /etc/nut/sentinel-notify.sh
sudo chown root:nut /etc/nut/upsd.users /etc/nut/upsmon.conf
sudo chmod 640 /etc/nut/upsd.users /etc/nut/upsmon.conf
```

Edit before starting:

- `/etc/nut/upsd.users`: replace both placeholder passwords.
- `/etc/nut/upsmon.conf`: set `MONITOR cyberpower@127.0.0.1 1 upsmon <upsmon-password> primary` with the password from `upsd.users`. On older NUT 2.7 (such as Debian 11 or Raspberry Pi OS Bullseye), replace `primary` with `master`.
- Create `/etc/nut/sentinel-notify.env` and restrict its permissions:

```bash
printf 'SENTINEL_URL=http://127.0.0.1:3000\nSENTINEL_API_TOKEN=<same token as sentinel.env>\n' \
  | sudo tee /etc/nut/sentinel-notify.env >/dev/null
sudo chown root:nut /etc/nut/sentinel-notify.env
sudo chmod 640 /etc/nut/sentinel-notify.env
```

Start NUT and verify:

```bash
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower                      # prints live UPS variables
upscmd -l cyberpower                 # lists supported instant commands
```

The section name (`[cyberpower]`) is the `NUT_UPS` value for the Sentinel server.

## 2. Sentinel server

### Option A: Docker (recommended)

```bash
cd deploy
cp sentinel.env.example sentinel.env
# edit sentinel.env: NUT_UPS, NUT_USER/NUT_PASS (admin user), SENTINEL_API_TOKEN
docker compose pull && docker compose up -d
```

To build the image locally instead of pulling from GHCR:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

`network_mode: host` lets the container reach NUT on `127.0.0.1:3493`, send Wake-on-LAN broadcasts on the LAN, and reach client agents directly. Open the dashboard at `http://<host>:3000`.

### Option B: systemd (no Docker)

Requires Node.js 24 LTS (or 22.12+) and pnpm 10.26.1.

```bash
cd server && pnpm install --frozen-lockfile && pnpm build && pnpm prune --prod
sudo useradd -r -s /usr/sbin/nologin ups-sentinel || true
sudo mkdir -p /opt/ups-sentinel
sudo cp -r . /opt/ups-sentinel/server
sudo cp ../deploy/sentinel.env.example /etc/ups-sentinel.env
sudo chmod 600 /etc/ups-sentinel.env
sudo chown ups-sentinel:ups-sentinel /etc/ups-sentinel.env
# Edit /etc/ups-sentinel.env and set DATA_DIR=/var/lib/ups-sentinel
sudo cp ../deploy/systemd/ups-sentinel-server.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now ups-sentinel-server
```

The systemd unit sets `StateDirectory=ups-sentinel`, which creates `/var/lib/ups-sentinel` owned by `ups-sentinel` with mode `0750`. Set `DATA_DIR=/var/lib/ups-sentinel` in `/etc/ups-sentinel.env` to use it.

## 3. Client agent (per machine)

```bash
git clone <repo> && cd ups-sentinel
sudo ./deploy/agent-install.sh
sudoedit /etc/ups-sentinel-agent.env       # set AGENT_TOKEN + AGENT_SERVER
sudo systemctl enable --now ups-sentinel-agent
```

If the client does not have Go installed, cross-compile a static binary on another machine and copy it over:

```bash
cd agent
# x86_64 Linux:
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent .
# 64-bit ARM / Raspberry Pi OS 64-bit:
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent .
# 32-bit ARM / Raspberry Pi OS 32-bit:
CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent .

scp ups-sentinel-agent client:/usr/local/bin/ups-sentinel-agent
```

## 4. Register the machine in the dashboard

1. Open the dashboard and click **Add machine**.
2. Fill in **Name**, **MAC** (for Wake-on-LAN, or leave blank for IP-only hosts like a Raspberry Pi), **IP**, **Agent port** (`8765`), and the same **Agent token** you configured in `/etc/ups-sentinel-agent.env`.
3. Set **Shutdown order** and **Delay after (s)** (lower order shuts down first).
4. Click **Save**, then click **Edit** on the saved machine to open the Edit dialog. Reveal and copy its **Agent ID** at the top of the dialog into `AGENT_ID` in `/etc/ups-sentinel-agent.env`, then run `sudo systemctl restart ups-sentinel-agent`.

## 5. Enable Web Push notifications (optional)

Browsers require HTTPS to register service workers and Web Push subscriptions.

1. Serve UPS Sentinel over HTTPS using a TLS reverse proxy (Caddy, Nginx, Traefik), Tailscale HTTPS, or Cloudflare Tunnel.
2. Set `COOKIE_SECURE=true` in `sentinel.env`.
3. Optionally set `VAPID_SUBJECT` to a valid `mailto:you@yourdomain.tld` or `https://yourdomain.tld` address (Apple APNs rejects `localhost` and IP literals). Leave `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` blank to auto-generate and store keys in `DATA_DIR/sentinel.json` (`0600`).
4. On desktop browsers or Android Chrome, open the dashboard over HTTPS and click **Enable on this device** in the **Push notifications** section.
5. On iOS 16.4+ Safari:
   - Open the HTTPS dashboard URL in Safari.
   - Tap the **Share** button at the bottom of Safari, tap **Add to Home Screen**, and tap **Add**.
   - Launch **UPS Sentinel** from the Home Screen and tap **Enable on this device**.
6. On iOS 16.4+ Chrome:
   - Open the HTTPS dashboard URL in Chrome.
   - Tap the **Share** button at the top-right of the address bar, tap **Add to Home Screen**, and tap **Add**.
   - Launch **UPS Sentinel** from the Home Screen and tap **Enable on this device**.

## 6. Test it

- **Ping.** Click **Ping** on the machine row to run an immediate `GET /status` check. You should see `reachable`, round-trip latency, and the agent version.
- **Wake.** Power the machine off and click **Wake** (requires WoL enabled in BIOS/UEFI, and Fast Startup disabled on Windows).
- **Shutdown.** Set `AGENT_DRY_RUN=1` (or `true`) in `/etc/ups-sentinel-agent.env`, restart the agent, and click **Shutdown** to verify authentication and wiring in `journalctl -u ups-sentinel-agent` without powering off. Remove `AGENT_DRY_RUN` once confirmed.
- **On battery.** With a safe test load, disconnect mains briefly and confirm `ONBATT` appears in the Activity Log. Test with `autoShutdownEnabled` off first if you want to verify detection before testing a real shutdown sequence.

## Troubleshooting

- **`Driver not connected` or USB permission errors.** See [`HARDWARE.md`](HARDWARE.md). On native Debian, Ubuntu, and Raspberry Pi OS installs, the `nut` package udev rules grant USB access to the `nut` user.
- **Dashboard shows `NUT UNREACHABLE`.** Check `NUT_HOST`, `NUT_PORT`, and `NUT_UPS` in `sentinel.env`, and verify `upsc <ups>` succeeds locally on the host.
- **Machine stuck `unknown` or `offline`.** Click **Ping** to see the exact connection error (such as `ECONNREFUSED`, `EHOSTUNREACH`, or `timed out`). If Ping fails, the agent port is not reachable from the Sentinel host (check firewall rules, `AGENT_LISTEN`, and that `ups-sentinel-agent` is running). If Ping succeeds but heartbeats do not arrive, check `AGENT_SERVER`, `AGENT_ID`, and `AGENT_TOKEN`.
- **Login bounces back to `/login`.** On a plain-HTTP LAN, `COOKIE_SECURE` must be unset or `false`. Only set `COOKIE_SECURE=true` when accessing the dashboard over HTTPS.
