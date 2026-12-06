# Wall

A family wall dashboard for a self-hosted home: an Android tablet on the wall shows the calendar,
weather and your home lab's health, and a small server on your own network feeds it. No cloud
account, no tracking: the tablet only talks to your server, and your server only talks to your
calendars, Open-Meteo and your own services.

- **Calendar** (home): clock, date, weather, today's events, the next six days, notes such as
  bin day, and a home lab health pill. Tap a name along the bottom to change its colour.
- **Home lab**: healthy/total services, 30-day uptime, "Needs attention" (slow or down services
  with a two-step restart button, hosts running hot or full), host stats and service groups.
- **Jellyfin** (optional): what is playing now and what was added recently.
- **Network** (optional): the DNS path (e.g. Pi-hole → proxy → upstream), Pi-hole stats, VPN and
  Tailscale devices.
- **Night**: a dim clock between 22:30 and 06:30 (configurable). Any tap wakes it.

Built for a 10–11" landscape tablet (made on a Samsung Galaxy Tab A8, 1280×800). Any Android 8+
device works; the web page also runs in any browser.

## How it fits together

```
Android tablet (Wall app) ──HTTP, your LAN/Tailscale──> wall server (Docker, host network, :8226)
                                                          ├─ ICS calendars (Google/iCloud secret addresses)
                                                          ├─ Open-Meteo weather (no key)
                                                          ├─ HTTP health checks + Docker container state
                                                          ├─ host stats (this server; others via scripts/host-stats.sh)
                                                          └─ docker restart, only for services marked restart: true
```

The server refuses requests from outside private LAN ranges and Tailscale (`allowNetworks`), and
the actions that change something (restart, colours, logs) need the device token. Calendar
addresses and the token stay on the server.

## Quick start (server)

You need Docker with the compose plugin on a Linux machine in your home network.

```sh
mkdir -p ~/wall && cd ~/wall
curl -fsSLO https://raw.githubusercontent.com/sinful1992/wall/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/sinful1992/wall/main/.env.example -o .env
curl -fsSL https://raw.githubusercontent.com/sinful1992/wall/main/config.example.yaml -o config.example.yaml
mkdir -p wall-data/data
sudo chown -R 1000:1000 wall-data/data            # the server runs as uid 1000 and writes here
cp config.example.yaml wall-data/config.yaml        # then edit it (see Configure)
printf 'DEVICE_TOKEN=%s\n' "$(head -c 24 /dev/urandom | base64 | tr -d '/+=')" > wall-data/secrets.env
chmod 600 wall-data/secrets.env
```

Edit `.env`: set `TZ` to your time zone (e.g. `Europe/Berlin`) and `DOCKER_GID` to
`getent group docker | cut -d: -f3`. Then:

```sh
docker compose up -d
curl -s http://localhost:8226/healthz     # ok
```

Create `wall-data/config.yaml` **before** the first `up`: if it is missing, Docker creates a
folder with that name and the server stops with "cannot read /config/config.yaml".

Open `http://<server-ip>:8226/` in a browser to see it. The tablet setup is in
[docs/tablet-setup.md](docs/tablet-setup.md).

### Settings (.env)

| Variable | Default | Meaning |
|---|---|---|
| `WD_DIR` | `./wall-data` | Folder with `config.yaml`, `secrets.env` and `data/` |
| `WD_PORT` | `8226` | Port the server listens on |
| `TZ` | `UTC` | Time zone for the calendar day, notes and night mode (a `timezone:` in config.yaml wins) |
| `DOCKER_GID` | `999` | The host's docker group id, for container state and restarts |
| `WD_IMAGE` / `WD_TAG` | `ghcr.io/sinful1992/wall` / `latest` | Image and tag; pin `sha-xxxxxxx` to stay on one release |

No restarts wanted? Delete the `group_add` block and the `docker.sock` line from
`docker-compose.yml`; services then show up/down from their health checks only.

### Configure (config.yaml)

`config.example.yaml` explains every block. The short version:

- `people` / `everyone`: names, colours and ICS addresses. Put the addresses in `secrets.env`
  (`CAL_ALEX=https://calendar.google.com/calendar/ical/…/basic.ics`) and write `env:CAL_ALEX`.
  Google: calendar settings → Integrate calendar → *Secret address in iCal format*.
- `location`: latitude/longitude for the weather. Leave out to hide it.
- `notes`: weekly or fortnightly reminders on the Today card.
- `services`: what to check (`check.url` is fetched from the server, so `localhost` works) and
  which containers the tablet may restart (`restart: true`). Keep DNS, VPN, security and password
  services off the restart list.
- `hosts`: `source: local` is this server; `source: file` reads stats written by
  `scripts/host-stats.sh` from cron (instructions at the top of the script).
- `jellyfin`, `network`: optional pages, see the example and `scripts/net-stats.sh`.

Restart the container after editing: `docker compose restart`.

### Try it with sample data (no tablet, no config)

```sh
git clone https://github.com/sinful1992/wall && cd wall
cd backend && npm ci && cd ../frontend && npm ci && npx vite build
MOCK=1 STATIC_DIR=dist node ../backend/src/index.js   # http://localhost:8226/?token=mock-device-token-0000
```

## The tablet app

Every server image carries the signed app that matches it. The tablet installs it once from
`http://<server-ip>:8226/app.apk` (or from the
[latest release](https://github.com/sinful1992/wall/releases/latest)) and from then on updates
itself from **your** server: when you pull a newer image, the app offers the update. Step by step,
including the Android settings a wall tablet needs: [docs/tablet-setup.md](docs/tablet-setup.md).

### Verify the app

Package `io.github.sinful1992.wall`, signed with one key since the first release. Signing
certificate SHA-256:

```
F8:80:52:11:0B:B1:27:81:DC:F9:BF:1A:DD:CD:BC:74:6C:2C:07:9B:B1:FC:2D:21:35:67:0B:95:76:89:24:8D
```

Check a downloaded APK with `apksigner verify --print-certs wall-*.apk` (Android build-tools) and
compare the `SHA-256 digest` line; each release also lists file checksums in `SHA256SUMS`.
Android may ask you to confirm an install or update (Play Protect: "Install anyway"); that is
expected for apps from outside the Play Store.

## Updating

```sh
docker compose pull && docker compose up -d
```

The tablet picks up the new app within six hours, or at once from its Setup screen. Roll back the
server by setting `WD_TAG=sha-<previous>` in `.env` and running the same command. The app cannot be
rolled back (Android refuses lower version codes); a fix comes as a newer release.

## API

| Call | What it does |
|---|---|
| `GET /api/state` | Everything the screens show |
| `POST /api/restart/:id` | Header `x-device-token`. 202 started, 401 token, 404 not restartable, 409 already restarting, 429 too many |
| `POST /api/restart-group` | Header `x-device-token`, body `{"group":"Media"}`: restarts the group's down/slow restartable services |
| `POST /api/settings/color` | Header `x-device-token`, body `{"kind":"person"\|"everyone"\|"host","id":"…","color":"#RRGGBB"}` |
| `GET /api/logs/:id?lines=N` | Header `x-device-token`. Last 1–200 log lines of a `restart: true` service, secret-looking values masked |
| `GET /api/app/version` | The app this server offers: `{versionCode, versionName, sha256, size, url}`, 404 when none |
| `GET /app.apk` | That APK |
| `GET /healthz` | Liveness |

## Development

```sh
cd backend && npx vitest run --coverage
cd frontend && npx vitest run --coverage && npx vite build && npx playwright test
```

The Android app (`android/`, Kotlin + Compose) is built and tested by CI (`.github/workflows/`):
Robolectric unit and UI tests, then a release APK signed from repository secrets. Merging to
`main` builds the image with that APK baked in, pushes it to GHCR and creates a GitHub Release.
Version codes are `2000 + commit count`, so they only go up.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE.md): free to use and change for personal, home and other
noncommercial use. Selling it or using it commercially needs the author's permission. The
source is published so you can read, check and build it.
