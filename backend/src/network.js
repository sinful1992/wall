import { readFile } from 'node:fs/promises';
import { Resolver } from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

/** net.json older than this is not shown (the cron writes it every minute). */
export const NET_STALE_S = 5 * 60;
/** stale-dns.json older than this is not shown and cannot drive a restart (cron: every 2 min). */
export const DNS_STALE_S = 10 * 60;
/** A WireGuard tunnel with traffic re-handshakes every 2 min; past this it counts as down. */
export const VPN_HANDSHAKE_MAX_S = 5 * 60;
/** Never restarted by "Restart affected", whatever the check says. */
export const NEVER_RESTART = ['vaultwarden', 'crowdsec', 'wireguard', 'wall-dashboard'];
/** At most this many containers in one "Restart affected" batch (a bad file cannot restart the server). */
export const MAX_BATCH = 40;

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max = 253) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);

/**
 * One DNS question for a random name under `domain`, so no cache along the way can answer it:
 * the reply has to come from the internet. Any DNS answer (even "no such name") proves the chain
 * works; SERVFAIL/REFUSED means this server answers but what is behind it does not; a timeout or
 * a refused socket means this server does not answer.
 */
export async function probeDns(server, { domain = 'example.com', timeoutMs = 2000, now = () => performance.now(), makeResolver } = {}) {
  const r = makeResolver ? makeResolver() : new Resolver({ timeout: timeoutMs, tries: 1 });
  r.setServers([server]);
  const name = `wall-${randomBytes(5).toString('hex')}.${domain}`;
  const t0 = now();
  const ms = () => Math.max(0, Math.round(now() - t0));
  try {
    await r.resolve4(name);
    return { answers: true, upstream: true, ms: ms() };
  } catch (err) {
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') return { answers: true, upstream: true, ms: ms() };
    if (err.code === 'ESERVFAIL' || err.code === 'EREFUSED') return { answers: true, upstream: false, ms: ms() };
    return { answers: false, upstream: null, ms: null, error: err.code ?? 'error' };
  }
}

/**
 * The route a lookup takes: home devices → each configured DNS server in order → the internet.
 * Each station is ok/false/null (unknown, because the one before it is down).
 */
export function buildPath(servers, probes, upstreamName) {
  const path = [{ id: 'home', name: 'Home devices', ok: true, ms: null, detail: null }];
  let reachable = true;
  servers.forEach((s, i) => {
    const p = probes[i];
    if (!reachable || !p) {
      path.push({ id: s.id, name: s.name, ok: null, ms: null, detail: null });
      return;
    }
    path.push({ id: s.id, name: s.name, ok: p.answers, ms: p.ms, detail: p.answers ? null : 'not answering' });
    if (!p.answers) reachable = false;
  });
  let upOk = null;
  if (reachable && probes.length >= servers.length && servers.length) {
    // Every server answered. The first one is what the house asks: if it got an answer from the
    // internet, names resolve. If it did not (SERVFAIL), find where its chain breaks: the next
    // server that still reaches the internet is fine on its own, so the link into it is broken
    // (e.g. Pi-hole -> DNS proxy down while the proxy itself works).
    const i = probes.findIndex((p) => p.upstream === false);
    if (i === -1 || probes[0].upstream === true) upOk = true;
    else {
      const j = probes.findIndex((p, k) => k > i && p.upstream === true);
      if (j === -1) upOk = false;
      else {
        upOk = true;
        path[i + 2] = { ...path[i + 2], link: false };
      }
    }
  }
  path.push({ id: 'upstream', name: upstreamName, ok: upOk, ms: null, detail: upOk === false ? "can't be reached" : null });
  return path;
}

export function verdict(path) {
  const at = path.findIndex((s) => s.ok === false || s.link === false);
  if (at > 0 && path[at].link === false && path[at].ok !== false) return { ok: false, text: `${path[at - 1].name} can't reach ${path[at].name}` };
  const bad = path.find((s) => s.ok === false);
  if (!bad) {
    if (path.some((s) => s.ok === null)) return { ok: null, text: 'DNS not checked yet' };
    return { ok: true, text: 'Names resolve normally' };
  }
  if (bad.id === 'upstream') return { ok: false, text: `${bad.name} can't be reached` };
  return { ok: false, text: `${bad.name} isn't answering` };
}

/** net.json's Pi-hole block, checked field by field: anything odd becomes null, never a crash. */
export function cleanPihole(p) {
  if (!p || typeof p !== 'object' || num(p.queries) == null) return null;
  const percent = num(p.percent);
  return {
    queries: p.queries,
    blocked: num(p.blocked),
    percent: percent == null ? null : Math.round(percent * 10) / 10,
    clients: num(p.clients),
    blocking: typeof p.blocking === 'boolean' ? p.blocking : null,
    topBlocked: str(p.topBlocked)
  };
}

export function cleanVpn(v) {
  if (!v || typeof v !== 'object') return null;
  const age = num(v.handshakeAgeS);
  const up = age != null && age >= 0 && age <= VPN_HANDSHAKE_MAX_S;
  return { up, handshakeAgeS: age != null && age >= 0 ? age : null, rx: num(v.rx), tx: num(v.tx) };
}

export function cleanDevices(list) {
  if (!Array.isArray(list)) return null;
  return list
    .filter((d) => d && str(d.name, 64))
    .slice(0, 50)
    .map((d) => ({
      name: d.name,
      os: str(d.os, 32) ?? '',
      online: d.online === true,
      self: d.self === true,
      lastSeen: str(d.lastSeen, 40) && !Number.isNaN(Date.parse(d.lastSeen)) ? d.lastSeen : null
    }));
}

/** stale-dns.json: only well-formed container names survive, so a bad file cannot steer a restart. */
export function cleanStuck(d) {
  if (!d || typeof d !== 'object' || num(d.at) == null) return null;
  const stuck = Array.isArray(d.stuck) ? d.stuck.filter((x) => x && typeof x.name === 'string' && NAME.test(x.name)).map((x) => x.name) : [];
  return { at: d.at, checked: num(d.checked) ?? 0, unreadable: num(d.unreadable) ?? 0, stuck: [...new Set(stuck)], blind: str(d.blind, 300) };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The Network page: live DNS probes from this server plus what scripts/net-stats.sh writes to the
 * data folder (Pi-hole numbers, VPN tunnel, Tailscale devices, containers stuck on dead DNS).
 * `restartStuck` restarts only what the latest fresh check flagged, never a name from the request.
 */
export function createNetwork({ network, services = [], dataDir, docker, activity, now = () => Date.now(), probe = probeDns, concurrency = 4, load }) {
  const loadFiles = load ?? (async () => ({ net: await readJson(join(dataDir, 'net.json')), dns: await readJson(join(dataDir, 'stale-dns.json')) }));
  const servers = network.dns;
  const never = new Set([...NEVER_RESTART, ...network.neverRestart, ...services.filter((s) => s.container && !s.restart).map((s) => s.container)]);
  let path = buildPath(servers, [], network.upstreamName);
  let checkedAt = null;
  let files = { net: null, dns: null };
  let running = null; // names being restarted right now
  let restartedAt = 0; // ms: stuck containers in a check older than this were just restarted
  let lastBatch = 0;

  async function refresh() {
    const probes = await Promise.all(servers.map((s) => probe(s.server, { domain: network.probeDomain })));
    path = buildPath(servers, probes, network.upstreamName);
    checkedAt = new Date(now()).toISOString();
    files = await loadFiles();
  }

  const fresh = (at, maxS) => num(at) != null && now() / 1000 - at <= maxS && at - now() / 1000 <= 120;

  function containers() {
    const d = cleanStuck(files.dns);
    if (!d || !fresh(d.at, DNS_STALE_S)) return null;
    // a check that ran before the last restart batch still lists what was just fixed
    const stuck = d.at * 1000 <= restartedAt ? [] : d.stuck;
    const restartable = stuck.filter((n) => !never.has(n)).slice(0, MAX_BATCH);
    return { checkedAt: new Date(d.at * 1000).toISOString(), checked: d.checked, unreadable: d.unreadable, blind: d.blind, stuck, restartable, restarting: running ?? [] };
  }

  function snapshot() {
    const net = files.net && fresh(files.net.at, NET_STALE_S) ? files.net : null;
    const stale = [];
    if (!net) stale.push('net');
    const c = containers();
    if (!c) stale.push('containers');
    return {
      checkedAt,
      verdict: verdict(path),
      path,
      pihole: net ? cleanPihole(net.pihole) : null,
      vpn: net ? cleanVpn(net.vpn) : null,
      devices: net ? cleanDevices(net.tailscale) : null,
      containers: c,
      stale
    };
  }

  /** Restart every container the latest fresh check found stuck. Returns { names } or { error, status }. */
  function restartStuck(by = 'web') {
    if (running) return { status: 409, error: 'already restarting' };
    if (now() - lastBatch < 2 * 60_000) return { status: 429, error: 'restarted a moment ago, wait for the next check' };
    const c = containers();
    if (!c) return { status: 409, error: 'no recent DNS check' };
    const names = c.restartable;
    if (!names.length) return { status: 200, names: [] };
    lastBatch = now();
    running = names;
    const queue = [...names];
    const worker = async () => {
      for (let n = queue.shift(); n; n = queue.shift()) {
        const settle = activity.start({ id: n, name: n, by });
        let ok = false;
        try {
          await docker.restart(n);
          ok = true;
        } catch {
          /* recorded as failed */
        }
        settle(ok);
      }
    };
    const done = Promise.all(Array.from({ length: Math.min(concurrency, names.length) }, worker)).finally(() => {
      running = null;
      restartedAt = now();
    });
    return { status: 202, names, done };
  }

  /** MOCK only: forget past batches (between e2e tests). */
  function reset() {
    running = null;
    restartedAt = 0;
    lastBatch = 0;
  }

  return { refresh, snapshot, restartStuck, reset, never };
}

/** config.yaml `network:` → normalised block, or null when the page is off. */
export function normaliseNetwork(raw, fail) {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') fail('network must be a block');
  const dns = raw.dns ?? [
    { id: 'pihole', name: 'Pi-hole', server: '127.0.0.1:53' }
  ];
  if (!Array.isArray(dns) || !dns.length) fail('network.dns must list at least one server');
  const ids = new Set();
  const out = dns.map((d, i) => {
    const where = `network.dns[${i}]`;
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(d?.id ?? '') || d.id === 'home' || d.id === 'upstream') fail(`${where}: id must be lower-case letters, digits, - or _ (not home/upstream)`);
    if (ids.has(d.id)) fail(`${where}: duplicate id "${d.id}"`);
    ids.add(d.id);
    if (!/^(\d{1,3}\.){3}\d{1,3}(:\d{1,5})?$/.test(String(d.server ?? ''))) fail(`${where}: server must be an IPv4 address, optionally with :port`);
    return { id: d.id, name: String(d.name ?? d.id), server: String(d.server) };
  });
  const never = raw.neverRestart ?? [];
  if (!Array.isArray(never) || never.some((n) => !NAME.test(String(n)))) fail('network.neverRestart must be a list of container names');
  return {
    dns: out,
    upstreamName: String(raw.upstreamName ?? 'Internet'),
    probeDomain: /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(raw.probeDomain ?? 'example.com')) ? String(raw.probeDomain ?? 'example.com') : fail('network.probeDomain must be a domain name'),
    neverRestart: never.map(String)
  };
}
