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

MSG="${1:-}"
if [ -n "$SENTINEL_API_TOKEN" ]; then
    set -- -H "Authorization: Bearer $SENTINEL_API_TOKEN"
else
    set --
fi

curl -fsS -m 5 -X POST "$SENTINEL_URL/api/ups/event" \
    -H "Content-Type: application/json" \
    "$@" \
    -d "{\"type\":\"${NOTIFYTYPE:-UNKNOWN}\",\"message\":\"$MSG\"}" \
    >/dev/null 2>&1 || logger -t sentinel-notify "failed to post $NOTIFYTYPE to $SENTINEL_URL"

exit 0
