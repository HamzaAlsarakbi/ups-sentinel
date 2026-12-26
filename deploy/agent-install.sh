#!/usr/bin/env bash
# Build and install the UPS Sentinel client agent on a Linux machine.
# Run as root from a checkout of the repo:  sudo ./deploy/agent-install.sh
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
    echo "Run as root: sudo $0" >&2
    exit 1
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN=/usr/local/bin/ups-sentinel-agent
ENV_FILE=/etc/ups-sentinel-agent.env
UNIT=/etc/systemd/system/ups-sentinel-agent.service

if ! command -v go >/dev/null 2>&1; then
    echo "Go toolchain not found. Install Go, or copy a prebuilt binary to $BIN." >&2
    exit 1
fi

TMP_BIN="$(mktemp)"
trap 'rm -f "$TMP_BIN"' EXIT

echo "Building static agent..."
(cd "$REPO_ROOT/agent" && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o "$TMP_BIN" .)
install -m 755 "$TMP_BIN" "$BIN"

if [ ! -f "$ENV_FILE" ]; then
    cp "$REPO_ROOT/deploy/agent-env.example" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    echo "Created $ENV_FILE — EDIT IT (set AGENT_TOKEN, AGENT_SERVER, AGENT_ID)."
fi

cp "$REPO_ROOT/deploy/systemd/ups-sentinel-agent.service" "$UNIT"
systemctl daemon-reload
echo
echo "Done. Next:"
echo "  1. Edit $ENV_FILE"
echo "  2. systemctl enable --now ups-sentinel-agent"
echo "  3. Add this machine in the Sentinel dashboard with the same token,"
echo "     re-open it in Edit to reveal/copy its Agent ID into AGENT_ID,"
echo "     then run: systemctl restart ups-sentinel-agent"
