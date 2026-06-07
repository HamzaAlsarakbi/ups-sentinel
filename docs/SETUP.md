# Setup guide

This walks through a full deployment: NUT on the UPS host, the Sentinel server,
and an agent on a client machine.

## Prerequisites

- A Linux host with the UPS connected over USB (referred to here as the host).
- Docker (recommended) **or** Node.js 22+ on the host for the server.
- Client machines on the same LAN with Wake-on-LAN enabled in BIOS/UEFI.

## 1. NUT on the UPS host

```bash
sudo apt install nut          # Debian/Ubuntu (package name "nut")
```

Confirm the UPS is seen and find its USB id:

```bash
lsusb | grep -i cyber
sudo nut-scanner -U           # suggests a ups.conf stanza
```

Copy the samples from `deploy/nut/` into `/etc/nut/` and edit them:

```bash
sudo cp deploy/nut/ups.conf.sample        /etc/nut/ups.conf
sudo cp deploy/nut/nut.conf.sample        /etc/nut/nut.conf
sudo cp deploy/nut/upsd.conf.sample       /etc/nut/upsd.conf
sudo cp deploy/nut/upsd.users.sample      /etc/nut/upsd.users
sudo cp deploy/nut/upsmon.conf.sample     /etc/nut/upsmon.conf
sudo cp deploy/nut/sentinel-notify.sh     /etc/nut/sentinel-notify.sh
sudo chmod +x /etc/nut/sentinel-notify.sh
sudo chown root:nut /etc/nut/upsd.users && sudo chmod 640 /etc/nut/upsd.users
```

**Edit before starting:**
- `upsd.users` — change both passwords.
- `upsmon.conf` — set `MONITOR ... <upsmon-password>` to match.
- Create `/etc/nut/sentinel-notify.env` with the hook's settings:
  ```sh
  SENTINEL_URL=http://127.0.0.1:3000
  SENTINEL_API_TOKEN=<same token you put in sentinel.env>
  ```

Start everything and verify:

```bash
sudo systemctl enable --now nut-server nut-monitor
upsc cyberpower                      # should print live variables
upscmd -l cyberpower                 # available commands
```

> The section name (`[cyberpower]`) is your `NUT_UPS` value for the server.

## 2. Sentinel server

### Option A — Docker (recommended)

```bash
cd deploy
cp sentinel.env.example sentinel.env
# edit sentinel.env: NUT_UPS, NUT_USER/NUT_PASS (the admin user), SENTINEL_API_TOKEN
docker compose up -d --build
```

`network_mode: host` is used so the container can reach NUT on localhost, send WoL
broadcasts, and reach client agents. The dashboard is on `http://<host>:3000`.

### Option B — systemd (no Docker)

```bash
cd server && pnpm install && pnpm build
sudo useradd -r -s /usr/sbin/nologin ups-sentinel || true
sudo cp -r . /opt/ups-sentinel/server
sudo cp ../deploy/sentinel.env.example /etc/ups-sentinel.env   # then edit
sudo cp ../deploy/systemd/ups-sentinel-server.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now ups-sentinel-server
```

Make sure `DATA_DIR` in the env file is writable by the `ups-sentinel` user.

## 3. Client agent (per machine)

```bash
git clone <repo> && cd ups-sentinel
sudo ./deploy/agent-install.sh
sudoedit /etc/ups-sentinel-agent.env       # set AGENT_TOKEN + AGENT_SERVER
sudo systemctl enable --now ups-sentinel-agent
```

No Go on the client? Build once on any machine and copy the binary:

```bash
cd agent && GOOS=linux GOARCH=amd64 go build -o ups-sentinel-agent .
scp ups-sentinel-agent client:/usr/local/bin/
```

## 4. Register the machine in the dashboard

1. Open the dashboard → **Add machine**.
2. Fill in name, **MAC** (for WoL), **IP**, **agent port** (8765), and the same
   **agent token** you set in the agent env.
3. Set the **shutdown order** and **delay** (lower order shuts down first).
4. Save, then copy the machine's `id` (from the edit dialog / row) into the
   agent's `AGENT_ID` and `sudo systemctl restart ups-sentinel-agent`.

The machine should now show **online** (heartbeat), and **Wake**/**Shutdown**
buttons will work.

## 5. Test it

- **Wake:** power the machine off, click **Wake** — it should boot (WoL must be
  enabled in BIOS and, on Windows, Fast Startup disabled).
- **Shutdown:** click **Shutdown** — the agent runs `AGENT_SHUTDOWN_CMD`. Use
  `AGENT_DRY_RUN=1` first to confirm wiring without actually powering off.
- **On battery:** with a safe test load, pull mains briefly and watch the log show
  `ONBATT`; or set a short grace period and verify the shutdown sequence ordering.
  Test with `autoShutdownEnabled` off first if you're unsure.

## Troubleshooting

- `Driver not connected` / permission errors: see the host-access notes in
  [`HARDWARE.md`](HARDWARE.md). On a host install the udev rules should handle it.
- Dashboard shows **NUT UNREACHABLE**: check `NUT_HOST`/`NUT_PORT`/`NUT_UPS` and
  that `upsd` is listening (`upsc <ups>` works locally).
- Machine stuck **unknown**: the agent isn't reaching the server (check
  `AGENT_SERVER`, `AGENT_ID`, token) and the agent port is reachable from the host.
