# Registering the Wall app (Android developer verification)

Android ties each app's package name to a verified developer and a signing key. Registered apps
install and update as before on certified devices; unregistered ones will need Android's
"advanced flow" (developer mode, a restart, a 24-hour wait) once enforcement reaches sideloaded
apps (participating stores in some regions since 30 Sep 2026, everywhere from 2027).

This is for the maintainer's account. People who only install the app need nothing from this page.

## What to register

| Field | Value |
|---|---|
| Package name | `io.github.sinful1992.wall` |
| Certificate SHA-256 | `F8:80:52:11:0B:B1:27:81:DC:F9:BF:1A:DD:CD:BC:74:6C:2C:07:9B:B1:FC:2D:21:35:67:0B:95:76:89:24:8D` |

The package name is new (never shipped before), so the fingerprint is the whole proof: Google asks
for a signed APK with a challenge file only for package names that already exist on devices.

## Steps

1. Sign in to Play Console with the developer account → **Android developer verification**
   (or the Android Developer Console, same account). Identity verification must be complete first;
   package registration stays blocked until it is.
2. **Packages** (Package names) → **Register package name** → enter `io.github.sinful1992.wall`.
3. **Add your key** → paste the SHA-256 above. Status becomes *In review*, then *Registered*
   (an email follows).
4. If the console still asks to **prove ownership** with an APK:
   - copy the snippet it shows;
   - add it as the repository secret `ADI_REGISTRATION` (Settings → Secrets and variables →
     Actions); CI then puts it in `assets/adi-registration.properties` of the next release APK;
   - push any commit to `main`, download `wall-<version>.apk` from that GitHub Release and upload
     it in the console.
   The secret can stay: the file is harmless in later builds.

## Check the fingerprint yourself

From any release APK (no access to the key needed):

```sh
apksigner verify --print-certs wall-<version>.apk | grep 'SHA-256'
```

The key itself is kept offline by the maintainer and in the repository's Actions secrets. Losing it
means installed tablets can no longer be updated and the package cannot be re-registered: keep a
backup.
