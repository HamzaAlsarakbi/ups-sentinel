#!/bin/sh
set -eu

SCRIPT_DIR="$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)"
NOTIFY_SCRIPT="$SCRIPT_DIR/sentinel-notify.sh"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

STUB_BIN="$TMP_DIR/bin"
mkdir -p "$STUB_BIN"

cat >"$STUB_BIN/curl" <<'EOF'
#!/bin/sh
set -eu
cat >"$STUB_CURL_STDIN"
: >"$STUB_CURL_ARGV"
: >"$STUB_CURL_DATA"
while [ "$#" -gt 0 ]; do
    printf '%s\n' "$1" >>"$STUB_CURL_ARGV"
    if [ "$1" = "-d" ] && [ "$#" -ge 2 ]; then
        shift
        printf '%s\n' "$1" >>"$STUB_CURL_ARGV"
        printf '%s' "$1" >"$STUB_CURL_DATA"
    fi
    shift
done
exit "${STUB_CURL_EXIT:-0}"
EOF

cat >"$STUB_BIN/logger" <<'EOF'
#!/bin/sh
set -eu
printf '%s\n' "$*" >"$STUB_LOGGER_OUT"
EOF

chmod +x "$STUB_BIN/curl" "$STUB_BIN/logger"

export PATH="$STUB_BIN:$PATH"
export STUB_CURL_STDIN="$TMP_DIR/curl.stdin"
export STUB_CURL_ARGV="$TMP_DIR/curl.argv"
export STUB_CURL_DATA="$TMP_DIR/curl.data"
export STUB_LOGGER_OUT="$TMP_DIR/logger.out"

fail() {
    printf 'FAIL: %s\n' "$1" >&2
    exit 1
}

reset_stubs() {
    rm -f "$STUB_CURL_STDIN" "$STUB_CURL_ARGV" "$STUB_CURL_DATA" "$STUB_LOGGER_OUT"
    unset STUB_CURL_EXIT SENTINEL_API_TOKEN SENTINEL_URL NOTIFYTYPE
}

# 1. JSON escaping of quotes, backslashes, tabs, CR, and multi-line strings in NOTIFYTYPE and $1
reset_stubs
TAB="$(printf '\t')"
CR="$(printf '\r')"
NL='
'
RAW_TYPE="ON\"BATT\\${TAB}${CR}${NL}LINE2"
RAW_MSG="Power \"lost\"\\now${TAB}here${CR}${NL}Second line"

SENTINEL_URL="http://127.0.0.1:3000" \
NOTIFYTYPE="$RAW_TYPE" \
    sh "$NOTIFY_SCRIPT" "$RAW_MSG"

EXPECTED_JSON='{"type":"ON\"BATT\\\t\r\nLINE2","message":"Power \"lost\"\\now\there\r\nSecond line"}'
ACTUAL_JSON="$(cat "$STUB_CURL_DATA")"
[ "$ACTUAL_JSON" = "$EXPECTED_JSON" ] || fail "escaped JSON mismatch: got [$ACTUAL_JSON], want [$EXPECTED_JSON]"

if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
assert data["type"] == sys.argv[2], (data["type"], sys.argv[2])
assert data["message"] == sys.argv[3], (data["message"], sys.argv[3])
' "$STUB_CURL_DATA" "$RAW_TYPE" "$RAW_MSG" || fail "python3 JSON validation failed"
fi

# 2. Unset NOTIFYTYPE defaults to UNKNOWN and omits Authorization header when token is unset
reset_stubs
SENTINEL_URL="http://127.0.0.1:3000" \
    sh "$NOTIFY_SCRIPT" "hello"

ACTUAL_JSON="$(cat "$STUB_CURL_DATA")"
EXPECTED_DEFAULT='{"type":"UNKNOWN","message":"hello"}'
[ "$ACTUAL_JSON" = "$EXPECTED_DEFAULT" ] || fail "default NOTIFYTYPE mismatch: got [$ACTUAL_JSON]"

if grep -q 'Authorization:' "$STUB_CURL_STDIN"; then
    fail "Authorization header should be omitted when SENTINEL_API_TOKEN is unset"
fi
grep -qx 'header = "Content-Type: application/json"' "$STUB_CURL_STDIN" || fail "missing Content-Type header in curl stdin config"

# 3. Sends Authorization: Bearer <token> via stdin (--config -), never in curl argv
reset_stubs
SECRET_TOKEN='tok-"secret"\123'
SENTINEL_URL="http://127.0.0.1:3000" \
SENTINEL_API_TOKEN="$SECRET_TOKEN" \
NOTIFYTYPE="ONBATT" \
    sh "$NOTIFY_SCRIPT" "on battery"

grep -qx -- '--config' "$STUB_CURL_ARGV" || fail "expected --config flag in curl argv"
if grep -Fq "$SECRET_TOKEN" "$STUB_CURL_ARGV"; then
    fail "SENTINEL_API_TOKEN leaked into curl argv"
fi
EXPECTED_AUTH='header = "Authorization: Bearer tok-\"secret\"\\123"'
grep -Fqx "$EXPECTED_AUTH" "$STUB_CURL_STDIN" || fail "missing escaped Authorization header in curl stdin: $(cat "$STUB_CURL_STDIN")"

# 4. Logs via logger and exits 0 when curl fails
reset_stubs
STUB_CURL_EXIT=22 \
SENTINEL_URL="http://127.0.0.1:3000" \
NOTIFYTYPE="LOWBATT" \
    sh "$NOTIFY_SCRIPT" "battery low" || fail "script must exit 0 even when curl fails"

[ -f "$STUB_LOGGER_OUT" ] || fail "expected logger to be called when curl fails"
grep -Fq 'failed to post LOWBATT to http://127.0.0.1:3000' "$STUB_LOGGER_OUT" || fail "unexpected logger output: $(cat "$STUB_LOGGER_OUT")"

printf 'PASS: sentinel-notify.sh tests\n'
