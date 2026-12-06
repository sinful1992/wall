#!/bin/sh
# Fails when a tracked file contains a private string (house addresses, names, paths) that must
# never reach this public repo. The list itself is private: one extended regex per line, from the
# SCRUB_PATTERNS environment variable (a CI secret) or a file given as $1. No list = skipped (forks).
# Fails closed: a pattern grep cannot read, or any grep error, is a failure, never "clean".
set -eu
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
pat=$tmp/patterns
if [ -n "${1:-}" ]; then cat "$1" > "$pat"; else printf '%s\n' "${SCRUB_PATTERNS:-}" > "$pat"; fi
# CRLF lists (edited on Windows) would match nothing; blank lines would match everything
tr -d '\r' < "$pat" | sed '/^[[:space:]]*$/d' > "$pat.clean"
if [ ! -s "$pat.clean" ]; then echo "scrub-check: no pattern list, skipped"; exit 0; fi
n=$(wc -l < "$pat.clean")
i=0
while IFS= read -r p; do
  i=$((i + 1))
  rc=0; printf '' | grep -E -e "$p" >/dev/null 2>&1 || rc=$?
  [ "$rc" -le 1 ] || { echo "scrub-check: pattern line $i is not a valid regex: failing"; exit 1; }
done < "$pat.clean"
git ls-files -z > "$tmp/files"
[ -s "$tmp/files" ] || { echo "scrub-check: no tracked files (not a git checkout?): failing"; exit 1; }
# one grep per file batch; stderr is kept apart so an error can never pass as "no match".
# print file:line only, never the matched text (CI logs are public)
rc=0
xargs -0 grep -IinE -f "$pat.clean" -- < "$tmp/files" > "$tmp/hits" 2> "$tmp/err" || rc=$?
if [ -s "$tmp/err" ]; then echo "scrub-check: grep failed:"; cut -c1-200 "$tmp/err"; exit 1; fi
if [ -s "$tmp/hits" ]; then
  echo "scrub-check: private strings found ($n patterns) at:"; cut -d: -f1,2 "$tmp/hits"; exit 1
fi
# xargs: 0 = all greps matched (impossible with no hits), 123 = some grep exited 1-125
[ "$rc" -eq 0 ] || [ "$rc" -eq 123 ] || { echo "scrub-check: xargs/grep exit $rc: failing"; exit 1; }
echo "scrub-check: clean ($n patterns, $(tr -cd '\0' < "$tmp/files" | wc -c) files)"
