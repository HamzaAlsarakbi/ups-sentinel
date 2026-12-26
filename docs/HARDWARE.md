# Hardware notes

## Tested UPS on `golem`

The connected UPS reports itself over USB as `CP1500PFCLCDa`:

```
Bus 001 Device 002: ID 0764:0601 Cyber Power System, Inc. PR1500LCDRT2U UPS
  idVendor   0x0764 Cyber Power System, Inc.
  idProduct  0x0601 PR1500LCDRT2U UPS
  iProduct   CP1500PFCLCDa          <-- the firmware's own model string
```

The `usb.ids` database maps `0764:0601` to "PR1500LCDRT2U", while the firmware product string is `CP1500PFCLCDa`. NUT drives it with `usbhid-ups` (subdriver "CyberPower HID 0.8"). Nominal real power is 1000 W on a single load bank with no independently switchable outlet groups.

## Verified NUT capabilities

These lists were probed live against the unit on `golem`. Other UPS models report different capabilities. The dashboard inspects `upscmd -l` and `upsrw -l` at runtime: beeper and self-test buttons are enabled only when advertised, load controls appear only if `load.off` or `load.on` is present, and internal `driver.*` writable variables are filtered out of the UI.

### Readable variables (selection)

| Variable | Example | Meaning |
|----------|---------|---------|
| `battery.charge` | `100` | Charge percent |
| `battery.runtime` | `3525` | Runtime left in seconds |
| `battery.voltage` | `27.5` | Battery voltage |
| `input.voltage` / `output.voltage` | `118.0` | Line voltage |
| `ups.load` | `12` | Load percent (of 1000 W nominal) |
| `ups.status` | `OL` | `OL` = on line, `OB` = on battery, `LB` = low battery |
| `ups.beeper.status` | `enabled` | Beeper state |
| `ups.test.result` | `Done and passed` | Last self-test result |

### Instant commands (`upscmd`)

`beeper.disable`, `beeper.enable`, `beeper.mute`, `load.off`, `load.on`, `load.off.delay`, `load.on.delay`, `shutdown.return`, `shutdown.stayoff`, `shutdown.stop`, `test.battery.start.quick`, `test.battery.start.deep`, `test.battery.stop`, `driver.killpower` (gated by `driver.flag.allow_killpower`).

> Warning: `load.off` cuts power to everything plugged into this single-bank UPS. The dashboard requires confirmation before executing it.

### Settable variables (`upsrw`)

`battery.charge.low`, `battery.runtime.low` (low-battery thresholds), `ups.delay.shutdown`, `ups.delay.start`.

## Host USB access (Ubuntu 24.04, Debian, and Raspberry Pi OS)

- `/dev/hidraw0` is owned by `root`. Installing NUT natively (`apt install nut`) on Ubuntu 24.04, Debian, or Raspberry Pi OS installs udev rules that grant the `nut` user USB access, so the driver runs unprivileged as `nut`.
- Inside a container, NUT udev rules are absent, so a containerized NUT driver must run as root (`user = root` in `ups.conf`, `upsd -u root`, and `--privileged -v /dev/bus/usb:/dev/bus/usb` or `--device`). Running NUT natively on the host and only the Sentinel server in Docker avoids that requirement.

## Raspberry Pi client notes

Raspberry Pi boards do not support hardware Wake-on-LAN. When adding a Raspberry Pi as a managed client in Sentinel, leave the MAC address empty and configure its IP address and `ups-sentinel-agent` for heartbeat, Ping, and graceful shutdown.

## Live probe command

The capabilities above were captured using a throwaway NUT container so the host stayed untouched:

```bash
docker run --rm --privileged -v /dev/bus/usb:/dev/bus/usb ubuntu:24.04 bash -c '
  apt-get update -qq && apt-get install -y -qq nut-server nut-client
  printf "user = root\n[ups]\n driver = usbhid-ups\n port = auto\n" > /etc/nut/ups.conf
  printf "MODE=standalone\n" > /etc/nut/nut.conf
  printf "LISTEN 127.0.0.1 3493\n" > /etc/nut/upsd.conf
  upsdrvctl start; upsd -u root; sleep 4
  upsc ups; upscmd -l ups; upsrw -l ups
'
```
