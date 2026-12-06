#!/bin/bash
# Collect the Network page's data on the home server for the wall dashboard.
#   net-stats.sh fast <data dir>   every minute: Pi-hole numbers, VPN tunnel, Tailscale devices -> net.json
#   net-stats.sh dns  <data dir>   every 2 min: containers stuck on a dead DNS address        -> stale-dns.json
# Cron on the home server (the user that owns <data dir>, in the docker group):
#   * * * * *   /path/to/net-stats.sh fast /srv/wall/wall-data/data
#   */2 * * * * /path/to/net-stats.sh dns  /srv/wall/wall-data/data
# Nothing secret leaves this script: no keys, no IP addresses, no endpoints. /api/state is readable
# by every device on the LAN, so only names, counts and times are written.
# Env overrides (tests): NS_PIHOLE (container), NS_WG (container), NS_WG_IF, NS_DOCKER, NS_TAILSCALE,
# NS_HELPER_IMAGE, NS_PROBE, NS_NOW.
set -u
mode=${1:-}
data=${2:-}
[ -n "$mode" ] && [ -n "$data" ] || { echo "usage: $0 fast|dns <data dir>" >&2; exit 2; }
DOCKER=${NS_DOCKER:-docker}
TAILSCALE=${NS_TAILSCALE:-tailscale}
PIHOLE=${NS_PIHOLE:-pihole}
WG=${NS_WG:-wireguard}
WG_IF=${NS_WG_IF:-wg0}
HELPER_IMAGE=${NS_HELPER_IMAGE:-alpine:latest}
PROBE=${NS_PROBE:-localhost}
now=${NS_NOW:-$(date +%s)}
command -v jq > /dev/null || { echo "net-stats: jq missing" >&2; exit 1; }
mkdir -p "$data"

write() {  # write <file> <json>: atomic, so the dashboard never reads half a file
    printf '%s\n' "$2" > "$data/$1.tmp" && mv "$data/$1.tmp" "$data/$1"
}

pihole_json() {
    local sum blk top
    sum=$(timeout 10 $DOCKER exec "$PIHOLE" pihole api stats/summary 2>/dev/null) || return 0
    blk=$(timeout 10 $DOCKER exec "$PIHOLE" pihole api dns/blocking 2>/dev/null) || blk=''
    top=$(timeout 10 $DOCKER exec "$PIHOLE" pihole api 'stats/top_domains?blocked=true&count=1' 2>/dev/null) || top=''
    # each answer is parsed on its own: a broken one only blanks its own field
    jq -cn --arg s "$sum" --arg b "$blk" --arg t "$top" '
      def j($x): try ($x | fromjson) catch null;
      def n($x): if ($x | type) == "number" then $x else null end;
      (j($s)) as $s | (j($b)) as $b | (j($t)) as $t
      | if (try ($s.queries.total | type) catch null) != "number" then null else {
          queries: $s.queries.total,
          blocked: n(try $s.queries.blocked catch null),
          percent: (n(try $s.queries.percent_blocked catch null) as $p | if $p == null then null else ($p * 10 | round / 10) end),
          clients: n(try $s.clients.active catch null),
          blocking: (try (if $b.blocking == "enabled" then true elif $b.blocking == "disabled" then false else null end) catch null),
          topBlocked: ((try ($t.domains[0].domain | strings) catch null) // null)
        } end' 2>/dev/null || true
}

vpn_json() {
    local hs tr
    # latest-handshakes and transfer only: `wg show dump` would print the private key
    hs=$(timeout 10 $DOCKER exec "$WG" wg show "$WG_IF" latest-handshakes 2>/dev/null) || return 0
    tr=$(timeout 10 $DOCKER exec "$WG" wg show "$WG_IF" transfer 2>/dev/null) || tr=''
    jq -cn --arg hs "$hs" --arg tr "$tr" --argjson now "$now" '
      ($hs | split("\n") | map(select(length > 0) | split("\t") | .[1] | tonumber? // 0) | max // 0) as $last
      | ($tr | split("\n") | map(select(length > 0) | split("\t")) ) as $t
      | { handshakeAgeS: (if $last > 0 then ($now - $last) else null end),
          rx: ($t | map(.[1] | tonumber? // 0) | add // 0),
          tx: ($t | map(.[2] | tonumber? // 0) | add // 0) }' 2>/dev/null || true
}

tailscale_json() {
    local st
    st=$(timeout 10 $TAILSCALE status --json 2>/dev/null) || return 0
    jq -c '
      def short: (((.DNSName // "") | split(".") | .[0]) // "") as $d | if $d != "" then $d else (.HostName // "?") end;
      [ (.Self | {name: short, os: (.OS // ""), online: true, lastSeen: null, self: true}) ] +
      ([.Peer // {} | .[] | {name: short, os: (.OS // ""), online: (.Online == true),
         lastSeen: (if (.LastSeen // "") | startswith("0001") then null else .LastSeen end), self: false}]
       | sort_by(.name))' <<< "$st" 2>/dev/null || true
}

# --- stale DNS (logic from homelab-monitoring-workflows stale-dns-check.sh) ---
upstreams() {  # Docker-written "# ExtServers: [host(127.0.0.53) 1.1.1.1]" -> one address per line
    local ext
    ext=$(sed -n 's/^# ExtServers: \[\(.*\)\]$/\1/p' <<< "$1" | head -1)
    [ -n "$ext" ] || return 0
    tr ' ' '\n' <<< "$ext" | sed -E 's/^host\((.*)\)$/\1/' | grep -v '^$'
}
declare -A ALIVE=()
alive() {
    if [ -z "${ALIVE[$1]:-}" ]; then
        dig +time=2 +tries=2 @"$1" "$PROBE" > /dev/null 2>&1
        [ $? -eq 9 ] && ALIVE[$1]=no || ALIVE[$1]=yes
    fi
    [ "${ALIVE[$1]}" = yes ]
}
dns_json() {
    local ps c mode conf total dead a checked=0 unreadable=0 stuck='[]' blind=null
    command -v dig > /dev/null || { jq -cn --argjson at "$now" '{at: $at, checked: 0, unreadable: 0, stuck: [], blind: "dig is missing"}'; return; }
    if ! ps=$(timeout 20 $DOCKER ps --format '{{.Names}}' 2>/dev/null); then
        jq -cn --argjson at "$now" '{at: $at, checked: 0, unreadable: 0, stuck: [], blind: "docker ps failed"}'; return
    fi
    while IFS= read -r c; do
        [ -n "$c" ] || continue
        mode=$(timeout 10 $DOCKER inspect -f '{{.HostConfig.NetworkMode}}' "$c" 2>/dev/null) || continue
        [[ "$mode" == host || "$mode" == container:* || "$mode" == none ]] && continue
        conf=$(timeout 10 $DOCKER exec "$c" cat /etc/resolv.conf 2>/dev/null) \
          || conf=$(timeout 30 $DOCKER run --rm --pull never --network "container:$c" --entrypoint cat "$HELPER_IMAGE" /etc/resolv.conf 2>/dev/null) \
          || { unreadable=$((unreadable + 1)); continue; }
        checked=$((checked + 1))
        total=0; dead=()
        while IFS= read -r a; do
            [ -n "$a" ] || continue
            total=$((total + 1))
            [[ "$a" == 127.* ]] || continue      # only loopback upstreams are judged
            alive "$a" || dead+=("$a")
        done < <(upstreams "$conf")
        if [ "$total" -gt 0 ] && [ "${#dead[@]}" -eq "$total" ]; then
            stuck=$(jq -c --arg n "$c" --arg d "${dead[*]}" '. + [{name: $n, dead: ($d | split(" "))}]' <<< "$stuck")
        fi
    done < <(sort <<< "$ps")
    if [ "$unreadable" -gt 0 ] && ! $DOCKER image inspect "$HELPER_IMAGE" > /dev/null 2>&1; then
        blind="\"helper image $HELPER_IMAGE is missing, $unreadable container(s) unchecked\""
    fi
    jq -cn --argjson at "$now" --argjson checked "$checked" --argjson un "$unreadable" --argjson stuck "$stuck" --argjson blind "$blind" \
      '{at: $at, checked: $checked, unreadable: $un, stuck: $stuck, blind: $blind}'
}

case "$mode" in
  fast)
    p=$(pihole_json); v=$(vpn_json); t=$(tailscale_json)
    write net.json "$(jq -cn --argjson at "$now" --argjson p "${p:-null}" --argjson v "${v:-null}" --argjson t "${t:-null}" \
      '{at: $at, pihole: $p, vpn: $v, tailscale: $t}')"
    ;;
  dns)
    exec 9> "$data/.stale-dns.lock"
    flock -n 9 || exit 0
    write stale-dns.json "$(dns_json)"
    ;;
  *) echo "usage: $0 fast|dns <data dir>" >&2; exit 2 ;;
esac
