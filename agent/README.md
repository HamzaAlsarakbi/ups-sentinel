# ups-sentinel-agent

A tiny Go daemon for machines managed by [UPS Sentinel](../README.md). It does two
things:

- **`POST /shutdown`** (requires `Authorization: Bearer <token>`) → runs the
  configured shutdown command (`systemctl poweroff` by default).
- **Heartbeat** → periodically POSTs to the server so the dashboard shows the
  machine as online. Also serves `GET /status` for liveness.

Standard library only — no dependencies.

## Build

```bash
go build -o ups-sentinel-agent .
# cross-compile, e.g. for another Linux box:
GOOS=linux GOARCH=arm64 go build -o ups-sentinel-agent .
```

## Run

```bash
AGENT_TOKEN=secret AGENT_SERVER=http://golem.local:3000 AGENT_ID=<id> \
  ./ups-sentinel-agent
```

| Flag / env | Default | Purpose |
|------------|---------|---------|
| `--listen` / `AGENT_LISTEN` | `:8765` | listen address |
| `--token` / `AGENT_TOKEN` | *(required)* | bearer token for shutdown |
| `--server` / `AGENT_SERVER` | — | Sentinel base URL (enables heartbeat) |
| `--id` / `AGENT_ID` | — | client id from the dashboard |
| `--shutdown-cmd` / `AGENT_SHUTDOWN_CMD` | `systemctl poweroff` | shutdown command |
| `--heartbeat` / `AGENT_HEARTBEAT` | `15s` | heartbeat interval |
| `--dry-run` / `AGENT_DRY_RUN=1` | off | log instead of shutting down |

See [`../deploy/agent-install.sh`](../deploy/agent-install.sh) for systemd install.
