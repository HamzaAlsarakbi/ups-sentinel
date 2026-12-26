#!/bin/sh
# /etc/nut/sentinel-notify.sh
#
# NUT upsmon NOTIFYCMD hook. upsmon runs this on power events with the message as
# $1 and the event name in $NOTIFYTYPE (ONBATT, LOWBATT, ONLINE, ...).
# It forwards the event to the UPS Sentinel server so the policy engine reacts
# immediately instead of waiting for the next poll.
#
# Configure these (e.g. in /etc/nut/sentinel-notify.env, sourced below):
SENTINEL_URL="${SENTINEL_URL:-http://127.0.0.1:3000}"
SENTINEL_API_TOKEN="${SENTINEL_API_TOKEN:-}"

# shellcheck source=/dev/null
[ -f /etc/nut/sentinel-notify.env ] && . /etc/nut/sentinel-notify.env

json_escape() {
    printf '%s.' "$1" | awk '
        BEGIN { ORS = "" }
        {
            if (NR > 1) out = out "\\n"
            n = length($0)
            for (i = 1; i <= n; i++) {
                c = substr($0, i, 1)
                if (c == "\\") out = out "\\\\"
                else if (c == "\"") out = out "\\\""
                else if (c == "\r") out = out "\\r"
                else if (c == "\t") out = out "\\t"
                else out = out c
            }
        }
        END {
            printf "%s", substr(out, 1, length(out) - 1)
        }
    '
}

TYPE_ESC="$(json_escape "${NOTIFYTYPE:-UNKNOWN}")"
MSG_ESC="$(json_escape "${1:-}")"
PAYLOAD="{\"type\":\"${TYPE_ESC}\",\"message\":\"${MSG_ESC}\"}"

# Pass headers via stdin (--config -) so SENTINEL_API_TOKEN never appears in ps argv.
{
    printf 'header = "Content-Type: application/json"\n'
    if [ -n "$SENTINEL_API_TOKEN" ]; then
        TOKEN_ESC="$(json_escape "$SENTINEL_API_TOKEN")"
        printf 'header = "Authorization: Bearer %s"\n' "$TOKEN_ESC"
    fi
} | curl -fsS -m 5 -X POST "$SENTINEL_URL/api/ups/event" \
    --config - \
    -d "$PAYLOAD" \
    >/dev/null 2>&1 || logger -t sentinel-notify "failed to post ${NOTIFYTYPE:-UNKNOWN} to $SENTINEL_URL"

exit 0
