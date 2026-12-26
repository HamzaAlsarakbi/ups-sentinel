# ups-sentinel-agent

A small Go daemon for client machines managed by [UPS Sentinel](../README.md). It exposes two HTTP endpoints and sends periodic heartbeats:

- `POST /shutdown` (requires `Authorization: Bearer <token>`): runs the configured shutdown command (`systemctl poweroff` by default). Duplicate concurrent triggers are ignored while a shutdown is already in progress.
- `GET /status` (and `HEAD /status`): unauthenticated liveness endpoint returning JSON status, agent version, and hostname. Used by the dashboard's manual **Ping** button.
- Heartbeat loop: periodically sends `POST /api/clients/heartbeat` with the client ID, per-client `AGENT_TOKEN`, and agent version so the dashboard marks the machine online.

Standard library only, with no external dependencies.

## Build and test

```bash
go vet ./...
go test -race ./...

# Static build for the current host:
CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent .

# Static cross-compiles for Linux targets:
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent-amd64 .
CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent-arm64 .
CGO_ENABLED=0 GOOS=linux GOARCH=arm GOARM=7 go build -trimpath -ldflags="-s -w" -o ups-sentinel-agent-armv7 .
```

## Run

```bash
AGENT_TOKEN=secret AGENT_SERVER=http://golem.local:3000 AGENT_ID=<id> \
  ./ups-sentinel-agent
```

| Flag / env | Default | Purpose |
|------------|---------|---------|
| `--listen` / `AGENT_LISTEN` | `:8765` | HTTP listen address |
| `--token` / `AGENT_TOKEN` | *(required)* | Shared secret for `POST /shutdown` bearer auth and heartbeat JSON auth |
| `--server` / `AGENT_SERVER` | unset | Sentinel base URL (set with `AGENT_ID` to enable heartbeats) |
| `--id` / `AGENT_ID` | unset | Client ID copied from the dashboard Edit dialog |
| `--shutdown-cmd` / `AGENT_SHUTDOWN_CMD` | `systemctl poweroff` | Command run on shutdown |
| `--heartbeat` / `AGENT_HEARTBEAT` | `15s` | Positive Go duration between heartbeats |
| `--dry-run` / `AGENT_DRY_RUN` | off | Log instead of powering off (`1`, `true`, `yes`, or `on`, case-insensitive) |

See [`../deploy/agent-install.sh`](../deploy/agent-install.sh) for automated systemd installation.
