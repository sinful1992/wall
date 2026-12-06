#!/usr/bin/env bash
# Upload the app signing key to a repo's GitHub Actions secrets (run once per repo).
# Usage: scripts/set-android-secrets.sh <dir with wall.jks + signing.properties> <owner/repo>
# The key is never committed. Losing it means installed apps can no longer be updated: back it up.
set -euo pipefail
D=${1:?key folder}
REPO=${2:?owner/repo}
pw=$(sed -n 's/^storePassword=//p' "$D/signing.properties")
base64 -w0 "$D/wall.jks" | gh secret set ANDROID_KEYSTORE_B64 -R "$REPO"
printf '%s' "$pw" | gh secret set ANDROID_KEYSTORE_PASSWORD -R "$REPO"
gh secret list -R "$REPO"
