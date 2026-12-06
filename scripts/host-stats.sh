#!/bin/sh
# Collect one host's stats over ssh into DATA_DIR/hosts/<id>.txt for the dashboard (source: file).
# Run from cron on the home server, e.g. every minute:
#   * * * * * /path/to/host-stats.sh nas admin@nas.lan /share/CACHEDEV1_DATA ~/.ssh/nas_key /srv/wall/wall-data/data
# Args: <id> <user@host> <disk path> <ssh key> <data dir> [temperature command]
# The default temperature command is QNAP's `getsysinfo cputmp`; pass another for other systems,
# e.g. "cat /sys/class/thermal/thermal_zone0/temp | sed 's/...$//'".
set -eu
id=$1 target=$2 disk=$3 key=$4 data=$5
temp_cmd=${6:-getsysinfo cputmp}
out="$data/hosts/$id.txt"
mkdir -p "$data/hosts"
tmp="$out.tmp"
ssh -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=8 "$target" "
  echo '#stat1'; head -1 /proc/stat; sleep 1
  echo '#stat2'; head -1 /proc/stat
  echo '#meminfo'; grep -E 'MemTotal|MemAvailable' /proc/meminfo
  echo '#uptime'; cat /proc/uptime
  echo '#df'; df -P '$disk' | tail -1
  echo '#temp'; $temp_cmd 2>/dev/null || true
" > "$tmp"
mv "$tmp" "$out"
