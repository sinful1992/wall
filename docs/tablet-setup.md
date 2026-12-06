# Setting up the tablet

The Wall app is a full-screen Android app (Android 8.0 or newer) that shows your wall server's
screens. It was built for a 10.5" landscape tablet (1280×800), but any Android tablet works. It
becomes the tablet's home screen, keeps the screen on, and updates itself from **your own** server.

You need: the server running (see the README), its address, e.g. `http://192.168.1.50:8226`, and
the `DEVICE_TOKEN` from your `secrets.env`.

## 1. Install the app

On the tablet, open the browser and go to `http://<server-ip>:8226/app.apk` (your server always
offers the app version that came with its image). Or download `wall-<version>.apk` from the project's
GitHub Releases page.

- Android asks to allow installs from the browser: **Settings → Allow from this source**, then go
  back and tap **Install**.
- Google Play Protect may say the app is unknown or "App blocked to protect your device". Play
  Protect can ask about any app that doesn't come from the Play Store. Tap **More details → Install anyway**. If you want to check the
  file first, compare its signing certificate with the SHA-256 in the README.

## 2. First start

The app opens **Wall settings** and asks for the server address.

1. **Server address**: `http://<server-ip>:8226`, nothing after the port. A Tailscale address or
   an `https://` address works too.
2. **Device token**: the `DEVICE_TOKEN` value. The wall shows without it, but restarts, colour
   changes and logs need it. A wrong token shows "Device token missing or wrong" when you try one.
3. Tap **Save**. The calendar appears within a few seconds. "Waiting for the home server…" means
   the tablet can't reach that address: check the address and that the server allows the
   tablet's network (`allowNetworks` in `config.yaml`; private LAN ranges and Tailscale are allowed
   by default).

To change these later, **press and hold the clock** on the calendar (or the waiting screen).

## 3. Make it the home screen

In Wall settings tap **Choose home app** and pick **Wall**, then **Always**. The Home button and
a restart now bring the wall back, and the tablet's own launcher stays out of the way. To get
back to Android, use **Android settings** in Wall settings, or pick your old launcher again there.

## 4. Let it reopen after updates

Android does not restart an app after it updates itself unless the app may "appear on top".
When Wall settings shows **Allow Wall to reopen after updates**, tap it and switch **Wall** on.
Without it, after an update the tablet sits on a blank home until someone touches it.

## 5. Stop Android from putting it to sleep

- **Samsung**: Settings → Battery → Background usage limits: make sure Wall is not in
  "Sleeping apps" or "Deep sleeping apps", and add it to "Never sleeping apps".
- **Other brands**: Settings → Apps → Wall → Battery → **Unrestricted** (or "Don't optimise").
- Settings → Lock screen → Screen lock type: **None** (or Swipe), so the wall is visible after a
  power cut. The app keeps the screen on while it is showing; the night screen dims it between
  the night hours set in `config.yaml`.
- Keep the tablet on its charger.

## 6. Updates

When you update the server image, the new app comes with it. The tablet checks your server at
start and every 6 hours, installs updates quietly at night when Android lets it, and shows an
**Update … · Install** banner otherwise. **Check for updates** in Wall settings asks at once.

Android may ask you to confirm an update ("Do you want to update this app?"), and Play Protect may
ask again as in step 1: confirm with **Update** / **Install anyway**. Updates only install over an
app signed with the same key, so a build you make yourself with another key needs the old app
removed first (which also removes its saved address and token).

## Building your own APK

`android/` builds with JDK 17 and the Android SDK (Gradle 8.14: `gradle assembleRelease`; there is no wrapper in the repo). Release builds
need `WD_VERSION_CODE` (a number above the installed one) and are only signed when
`ANDROID_KEYSTORE_B64` and `ANDROID_KEYSTORE_PASSWORD` are set. `WD_APP_ID` changes the package
name, so your build installs next to the public one instead of over it.
