# Changelog

## 0.7.2
- Server: a calendar written as `env:NAME` whose variable is not set in `secrets.env` is now
  skipped with a warning in the log, instead of stopping the server. An unedited copy of
  `config.example.yaml` now starts (it crash-looped on "CAL_FAMILY is not set"). A missing
  `DEVICE_TOKEN` still stops it.

## 0.7.1 — first public release (6 Dec 2026)
- Licence: PolyForm Noncommercial 1.0.0 (LICENSE.md).
- Public: code, server image (`ghcr.io/sinful1992/wall`) and signed app on GitHub Releases.
- App: new package name `io.github.sinful1992.wall`. A tablet on an earlier private build installs
  it once by hand (it lands next to the old app), then removes the old one.
- App: the first run asks for your server's address (no built-in address); plain `http://` works
  for any server you enter, `https://` too.
- App: version codes are `2000 + commit count`, above every earlier private build.
- Server: `docker-compose.yml` takes its folder, port, time zone, docker group and image from `.env`
  (`.env.example`); the time zone defaults to `TZ`, then UTC.
- Server: example config, scripts and tests use example names and addresses only.
- Server: the container health check follows `PORT` (was fixed to 8226).
- CI: every `main` build publishes the image and a GitHub Release (`wall-<version>.apk`, `app.json`,
  `SHA256SUMS`); the first publish of a repo starts above version code 1058.
- Docs: README quick start, `docs/tablet-setup.md`, `docs/play-registration.md`.

## Before 0.7
0.1–0.6 were private builds for one home: the web dashboard (calendar, home lab, night), the
native Android app with self-update from the server, restarts, logs and activity, the Network page,
Jellyfin "Now playing", and calendar event notes.
