# Hardware notes

## The unit on `golem`

The connected UPS reports itself over USB as **`CP1500PFCLCDa`**:

```
Bus 001 Device 002: ID 0764:0601 Cyber Power System, Inc. PR1500LCDRT2U UPS
  idVendor   0x0764 Cyber Power System, Inc.
  idProduct  0x0601 PR1500LCDRT2U UPS
  iProduct   CP1500PFCLCDa          <-- the firmware's own model string
```

The `usb.ids` database maps `0764:0601` to the label "PR1500LCDRT2U", but the
device's own product string is `CP1500PFCLCDa`. NUT drives it with the generic
`usbhid-ups` driver (subdriver "CyberPower HID 0.8"). Nominal real power 1000 W,
single load bank (no independently switchable outlet groups).

## Verified NUT capabilities

Probed live against the actual unit. **Read these as ground truth for `golem`;**
other UPS models will differ — the dashboard only shows controls reported by
`upscmd -l` / `upsrw -l`, so it adapts automatically.

### Readable variables (selection)

| Variable | Example | Meaning |
|----------|---------|---------|
| `battery.charge` | `100` | charge % |
| `battery.runtime` | `3525` | runtime left (seconds) |
| `battery.voltage` | `27.5` | battery voltage |
| `input.voltage` / `output.voltage` | `118.0` | line voltage |
| `ups.load` | `12` | load % (of 1000 W nominal) |
| `ups.status` | `OL` | `OL`=on line, `OB`=on battery, `LB`=low battery |
| `ups.beeper.status` | `enabled` | beeper state |
| `ups.test.result` | `Done and passed` | last self-test |

### Instant commands (`upscmd`)

`beeper.disable`, `beeper.enable`, `beeper.mute`,
`load.off`, `load.on`, `load.off.delay`, `load.on.delay`,
`shutdown.return`, `shutdown.stayoff`, `shutdown.stop`,
`test.battery.start.quick`, `test.battery.start.deep`, `test.battery.stop`,
`driver.killpower` (gated by `driver.flag.allow_killpower`).

> ⚠ `load.off` cuts power to **everything** on the UPS (single load bank). The
> dashboard guards it behind a confirmation.

### Settable variables (`upsrw`)

`battery.charge.low`, `battery.runtime.low` (the LB thresholds),
`ups.delay.shutdown`, `ups.delay.start`.

## Host access gotchas (Ubuntu 24.04)

- `/dev/hidraw0` is `root`-owned. A normal `apt install nut` ships udev rules that
  grant the `nut` user access, so the driver works as the `nut` user on the host.
- **Inside a container** there are no NUT udev rules, so the driver must run as
  root: set `user = root` in `ups.conf`, run `upsd -u root`, and pass the device
  in with `--privileged -v /dev/bus/usb:/dev/bus/usb` (or `--device`). This is why
  the recommended deployment runs **NUT on the host** and only the Sentinel server
  in a container.

## How these were probed

A throwaway NUT container was used so the host stayed untouched:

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
