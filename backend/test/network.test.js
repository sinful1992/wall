// Task 230: the Network page — DNS path probes, net.json / stale-dns.json, "Restart affected".
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { probeDns, buildPath, verdict, cleanPihole, cleanVpn, cleanDevices, cleanStuck, createNetwork, normaliseNetwork, NEVER_RESTART } from '../src/network.js';
import { createActivity } from '../src/activity.js';
import { createServer } from '../src/server.js';
import { createApp } from '../src/app.js';
import { mockConfig } from '../src/mock.js';
import { normalise } from '../src/config.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'wd230-'));
const servers = [];
afterEach(() => {
  while (servers.length) servers.pop().close();
});
async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

const fakeResolver = (outcome) => () => {
  const r = { servers: null, asked: null };
  r.setServers = (s) => (r.servers = s);
  r.resolve4 = async (name) => {
    r.asked = name;
    fakeResolver.last = r;
    if (outcome === 'ok') return ['1.2.3.4'];
    const e = new Error(outcome);
    e.code = outcome;
    throw e;
  };
  return r;
};

describe('probeDns', () => {
  it('maps answers, upstream failures and silence', async () => {
    const p = (o) => probeDns('1.2.3.4:53', { makeResolver: fakeResolver(o) });
    expect(await p('ok')).toMatchObject({ answers: true, upstream: true });
    expect(await p('ENOTFOUND')).toMatchObject({ answers: true, upstream: true }); // NXDOMAIN came from the internet
    expect(await p('ENODATA')).toMatchObject({ answers: true, upstream: true });
    expect(await p('ESERVFAIL')).toMatchObject({ answers: true, upstream: false });
    expect(await p('EREFUSED')).toMatchObject({ answers: true, upstream: false });
    expect(await p('ETIMEOUT')).toEqual({ answers: false, upstream: null, ms: null, error: 'ETIMEOUT' });
    expect(await p('ECONNREFUSED')).toMatchObject({ answers: false, error: 'ECONNREFUSED' });
  });

  it('asks a fresh random name each time (no cache can answer) at the given server', async () => {
    await probeDns('10.0.0.2:5053', { makeResolver: fakeResolver('ok'), domain: 'probe.test' });
    const a = fakeResolver.last.asked;
    expect(fakeResolver.last.servers).toEqual(['10.0.0.2:5053']);
    await probeDns('10.0.0.2:5053', { makeResolver: fakeResolver('ok'), domain: 'probe.test' });
    expect(a).toMatch(/^wall-[0-9a-f]{10}\.probe\.test$/);
    expect(fakeResolver.last.asked).not.toBe(a);
  });

  it('times the answer', async () => {
    let t = 100;
    const r = await probeDns('x', { makeResolver: fakeResolver('ok'), now: () => (t += 12.4) });
    expect(r.ms).toBe(12);
  });

  it('a real resolver on a closed port reports no answer (not a throw)', async () => {
    const r = await probeDns('127.0.0.1:1', { timeoutMs: 300 });
    expect(r.answers).toBe(false);
  });
});

describe('buildPath + verdict', () => {
  const S = [
    { id: 'pihole', name: 'Pi-hole' },
    { id: 'proxy', name: 'DNS proxy' }
  ];
  const ok = (ms) => ({ answers: true, upstream: true, ms });
  it('all good', () => {
    const p = buildPath(S, [ok(9), ok(21)], 'Cloudflare');
    expect(p.map((s) => [s.id, s.ok, s.ms])).toEqual([
      ['home', true, null],
      ['pihole', true, 9],
      ['proxy', true, 21],
      ['upstream', true, null]
    ]);
    expect(verdict(p)).toEqual({ ok: true, text: 'Names resolve normally' });
  });
  it('Pi-hole silent: everything after it is unknown, verdict names Pi-hole', () => {
    const p = buildPath(S, [{ answers: false }, ok(5)], 'Cloudflare');
    expect(p.map((s) => s.ok)).toEqual([true, false, null, null]);
    expect(verdict(p)).toEqual({ ok: false, text: "Pi-hole isn't answering" });
  });
  it('proxy silent', () => {
    const p = buildPath(S, [{ answers: true, upstream: false, ms: 3 }, { answers: false }], 'Cloudflare');
    expect(verdict(p).text).toBe("DNS proxy isn't answering");
    expect(p[3].ok).toBeNull();
  });
  it('internet unreachable: the proxy answers SERVFAIL', () => {
    const p = buildPath(S, [{ answers: true, upstream: false, ms: 3 }, { answers: true, upstream: false, ms: 2000 }], 'Cloudflare');
    expect(p[3]).toMatchObject({ ok: false, detail: "can't be reached" });
    expect(verdict(p)).toEqual({ ok: false, text: "Cloudflare can't be reached" });
  });
  it('before the first check nothing is claimed', () => {
    expect(verdict(buildPath(S, [], 'X'))).toEqual({ ok: null, text: 'DNS not checked yet' });
  });
});

describe('cleaning the cron files', () => {
  it('pihole: bad or missing fields become null, never a crash', () => {
    expect(cleanPihole(null)).toBeNull();
    expect(cleanPihole({ queries: 'lots' })).toBeNull();
    expect(cleanPihole({ queries: 10, blocked: 'x', percent: 21.7746, blocking: 'enabled', topBlocked: 'a'.repeat(300) })).toEqual({
      queries: 10,
      blocked: null,
      percent: 21.8,
      clients: null,
      blocking: null,
      topBlocked: null
    });
    expect(cleanPihole({ queries: 0, blocked: 0, percent: 0, clients: 0, blocking: false, topBlocked: null })).toMatchObject({ queries: 0, blocking: false });
  });
  it('vpn: up only with a recent handshake', () => {
    expect(cleanVpn(null)).toBeNull();
    expect(cleanVpn({ handshakeAgeS: 30, rx: 1, tx: 2 })).toEqual({ up: true, handshakeAgeS: 30, rx: 1, tx: 2 });
    expect(cleanVpn({ handshakeAgeS: 301 }).up).toBe(false);
    expect(cleanVpn({ handshakeAgeS: 300 }).up).toBe(true);
    expect(cleanVpn({ handshakeAgeS: null })).toMatchObject({ up: false, handshakeAgeS: null }); // never shook hands
    expect(cleanVpn({ handshakeAgeS: -5 })).toMatchObject({ up: false, handshakeAgeS: null }); // clock skew
  });
  it('devices: only named entries, at most 50, odd fields defaulted', () => {
    expect(cleanDevices({})).toBeNull();
    const many = Array.from({ length: 80 }, (_, i) => ({ name: `d${i}`, online: 'yes' }));
    const out = cleanDevices([null, { name: '' }, { name: 'ok', os: 'linux', online: true, lastSeen: 'garbage' }, ...many]);
    expect(out).toHaveLength(50);
    expect(out[0]).toEqual({ name: 'ok', os: 'linux', online: true, self: false, lastSeen: null });
    expect(out[1].online).toBe(false);
    expect(cleanDevices([])).toEqual([]);
  });
  it('stuck: only container-shaped names survive, duplicates once', () => {
    expect(cleanStuck(null)).toBeNull();
    expect(cleanStuck({ stuck: [] })).toBeNull(); // no time stamp
    const d = cleanStuck({ at: 5, stuck: [{ name: 'a' }, { name: 'a' }, { name: '../etc' }, { name: '-x' }, { name: 'b b' }, { name: 'ok.1_x-y' }, 'str', null] });
    expect(d.stuck).toEqual(['a', 'ok.1_x-y']);
    expect(cleanStuck({ at: 5, stuck: 'nope' }).stuck).toEqual([]);
  });
});

describe('config: network block', () => {
  const fail = (m) => {
    throw new Error(m);
  };
  it('off unless configured', () => {
    expect(normaliseNetwork(undefined, fail)).toBeNull();
    expect(normaliseNetwork(false, fail)).toBeNull();
  });
  it('defaults and validation', () => {
    expect(normaliseNetwork({}, fail)).toMatchObject({ dns: [{ id: 'pihole', server: '127.0.0.1:53' }], upstreamName: 'Internet', probeDomain: 'example.com', neverRestart: [] });
    expect(() => normaliseNetwork('yes', fail)).toThrow(/block/);
    expect(() => normaliseNetwork({ dns: [] }, fail)).toThrow(/at least one/);
    expect(() => normaliseNetwork({ dns: [{ id: 'a', server: 'pihole.lan' }] }, fail)).toThrow(/IPv4/);
    expect(() => normaliseNetwork({ dns: [{ id: 'home', server: '1.1.1.1' }] }, fail)).toThrow(/not home/);
    expect(() => normaliseNetwork({ dns: [{ id: 'a', server: '1.1.1.1' }, { id: 'a', server: '1.0.0.1' }] }, fail)).toThrow(/duplicate/);
    expect(() => normaliseNetwork({ neverRestart: ['ok', 'bad name'] }, fail)).toThrow(/neverRestart/);
    expect(() => normaliseNetwork({ probeDomain: 'x; rm' }, fail)).toThrow(/probeDomain/);
  });
  it('flows through normalise()', () => {
    const cfg = normalise({ deviceToken: 'abcdefghijklmnop', network: { dns: [{ id: 'pihole', name: 'Pi-hole', server: '192.168.0.10:53' }], upstreamName: 'Cloudflare' } });
    expect(cfg.network.dns[0]).toEqual({ id: 'pihole', name: 'Pi-hole', server: '192.168.0.10:53' });
    expect(normalise({ deviceToken: 'abcdefghijklmnop' }).network).toBeNull();
  });
});

function harness({ files, services = [], neverRestart = [], restart } = {}) {
  let t = Date.parse('2026-12-05T10:00:00Z');
  const now = () => t;
  const restarted = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const docker = {
    async restart(n) {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (restart) await restart(n);
      restarted.push(n);
    }
  };
  const activity = createActivity(null, now);
  const state = { files: files ?? { net: null, dns: null } };
  const net = createNetwork({
    network: { dns: [{ id: 'pihole', name: 'Pi-hole', server: '1.1.1.1:53' }], upstreamName: 'Cloudflare', probeDomain: 'example.com', neverRestart },
    services,
    docker,
    activity,
    now,
    probe: async () => ({ answers: true, upstream: true, ms: 7 }),
    load: async () => state.files
  });
  return { net, state, restarted, activity, advance: (ms) => (t += ms), at: () => Math.floor(t / 1000), max: () => maxInFlight };
}

describe('createNetwork', () => {
  it('shows nothing from stale or future-dated files, and says which are stale', async () => {
    const h = harness();
    await h.net.refresh();
    expect(h.net.snapshot()).toMatchObject({ pihole: null, vpn: null, devices: null, containers: null, stale: ['net', 'containers'] });
    h.state.files = { net: { at: h.at() - 301, pihole: { queries: 1 } }, dns: { at: h.at() - 601, stuck: [] } };
    await h.net.refresh();
    expect(h.net.snapshot()).toMatchObject({ pihole: null, containers: null, stale: ['net', 'containers'] });
    h.state.files = { net: { at: h.at() + 3600, pihole: { queries: 1 } }, dns: { at: h.at() + 3600, stuck: [] } };
    await h.net.refresh();
    expect(h.net.snapshot().stale).toEqual(['net', 'containers']);
    h.state.files = { net: { at: h.at() - 60, pihole: { queries: 1 } }, dns: { at: h.at() - 60, checked: 30, stuck: [] } };
    await h.net.refresh();
    const s = h.net.snapshot();
    expect(s.stale).toEqual([]);
    expect(s.pihole.queries).toBe(1);
    expect(s.containers).toMatchObject({ checked: 30, stuck: [], restartable: [] });
    expect(s.verdict.ok).toBe(true);
    expect(s.path[1]).toMatchObject({ id: 'pihole', ok: true, ms: 7 });
  });

  it('Restart affected: only flagged names, never the no-list or services marked not restartable', async () => {
    const h = harness({ services: [{ id: 'vw', container: 'vault2', restart: false }, { id: 'j', container: 'jellyseerr', restart: true }], neverRestart: ['keepme'] });
    h.state.files = { net: null, dns: { at: h.at(), stuck: ['jellyseerr', 'radarr', 'vaultwarden', 'wireguard', 'crowdsec', 'vault2', 'keepme'].map((name) => ({ name })) } };
    await h.net.refresh();
    expect(h.net.snapshot().containers.restartable).toEqual(['jellyseerr', 'radarr']);
    const r = h.net.restartStuck('dns');
    expect(r).toMatchObject({ status: 202, names: ['jellyseerr', 'radarr'] });
    expect(h.net.snapshot().containers.restarting).toEqual(['jellyseerr', 'radarr']);
    expect(h.net.restartStuck('dns')).toMatchObject({ status: 409 }); // already running
    await r.done;
    expect(h.restarted.sort()).toEqual(['jellyseerr', 'radarr']);
    expect(h.activity.list().map((a) => [a.id, a.by, a.result])).toEqual([
      ['radarr', 'dns', 'ok'],
      ['jellyseerr', 'dns', 'ok']
    ]);
    // the check that flagged them is older than the restart: shown as fixed until the next check
    expect(h.net.snapshot().containers).toMatchObject({ stuck: [], restartable: [], restarting: [] });
    expect(h.net.restartStuck('dns')).toMatchObject({ status: 429 }); // cooldown
    for (const n of NEVER_RESTART) expect(h.net.never.has(n)).toBe(true);
  });

  it('a newer check that still finds them shows them again (restart did not help)', async () => {
    const h = harness();
    h.state.files = { net: null, dns: { at: h.at(), stuck: [{ name: 'a' }] } };
    await h.net.refresh();
    await h.net.restartStuck().done;
    h.advance(120_000);
    h.state.files.dns = { at: h.at(), stuck: [{ name: 'a' }] };
    await h.net.refresh();
    expect(h.net.snapshot().containers.stuck).toEqual(['a']);
    expect(h.net.restartStuck()).toMatchObject({ status: 202 }); // cooldown over
  });

  it('no fresh check: refuses; nothing stuck: 200 with no names', async () => {
    const h = harness();
    await h.net.refresh();
    expect(h.net.restartStuck()).toMatchObject({ status: 409, error: 'no recent DNS check' });
    h.state.files = { net: null, dns: { at: h.at(), stuck: [] } };
    await h.net.refresh();
    expect(h.net.restartStuck()).toEqual({ status: 200, names: [] });
  });

  it('30 stuck containers: all restarted, at most 4 at a time; a failing one is logged failed and the rest go on', async () => {
    const h = harness({ restart: async (n) => (n === 'c7' ? Promise.reject(new Error('boom')) : undefined) });
    const names = Array.from({ length: 30 }, (_, i) => `c${i}`);
    h.state.files = { net: null, dns: { at: h.at(), stuck: names.map((name) => ({ name })) } };
    await h.net.refresh();
    const r = h.net.restartStuck('dns');
    expect(r.names).toHaveLength(30);
    await r.done;
    expect(h.max()).toBeLessThanOrEqual(4);
    expect(h.restarted).toHaveLength(29);
    expect(h.activity.list()).toHaveLength(20); // the list keeps the newest 20
    expect(h.activity.list().find((a) => a.id === 'c7')?.result ?? 'gone').toMatch(/failed|gone/);
  });
});

describe('/api/dns/restart-stuck and /api/state (MOCK app)', () => {
  const TOKEN = mockConfig.deviceToken;
  async function mockApp() {
    const app = createApp({ config: mockConfig, mock: true, mockDelayScale: 0, mockRestartMs: 40 });
    await app.tick();
    return { app, url: await listen(createServer({ app, log: {} })) };
  }
  it('state carries the network block', async () => {
    const { url } = await mockApp();
    const s = await (await fetch(`${url}/api/state`)).json();
    expect(s.network.verdict.text).toBe('Names resolve normally');
    expect(s.network.containers.stuck).toEqual(['jellyseerr', 'radarr']);
    expect(s.network.devices.find((d) => d.name === 'tablet-quillon').online).toBe(false);
    expect(JSON.stringify(s.network)).not.toMatch(/\d+\.\d+\.\d+\.\d+/); // no addresses leak
  });
  it('token, method, then restarts and the list clears', async () => {
    const { app, url } = await mockApp();
    const post = (h = {}) => fetch(`${url}/api/dns/restart-stuck`, { method: 'POST', headers: h });
    expect((await fetch(`${url}/api/dns/restart-stuck`)).status).toBe(405);
    expect((await post()).status).toBe(401);
    expect((await post({ 'x-device-token': 'wrong-token-wrong!' })).status).toBe(401);
    const r = await post({ 'x-device-token': TOKEN });
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ ok: true, names: ['jellyseerr', 'radarr'] });
    expect((await post({ 'x-device-token': TOKEN })).status).toBe(409);
    await new Promise((r) => setTimeout(r, 120));
    await app.tick();
    const s = await (await fetch(`${url}/api/state`)).json();
    expect(s.network.containers.stuck).toEqual([]);
    expect(s.lab.activity.slice(0, 2).map((a) => a.by)).toEqual(['dns', 'dns']);
    expect((await post({ 'x-device-token': TOKEN })).status).toBe(429);
    await fetch(`${url}/api/mock/reset`, { method: 'POST' });
    expect((await post({ 'x-device-token': TOKEN })).status).toBe(202);
  });
  it('404 when the page is off', async () => {
    const app = createApp({ config: { ...mockConfig, network: null }, mock: true, mockDelayScale: 0 });
    await app.tick();
    expect(app.snapshot().network).toBeNull();
    const url = await listen(createServer({ app, log: {} }));
    expect((await fetch(`${url}/api/dns/restart-stuck`, { method: 'POST', headers: { 'x-device-token': TOKEN } })).status).toBe(404);
  });
  it('a throwing probe or loader is an error entry, not a crash', async () => {
    const app = createApp({ config: mockConfig, mock: true, mockDelayScale: 0, networkOptions: { probe: async () => Promise.reject(new Error('dns down')) } });
    await app.tick();
    expect(app.snapshot().errors).toContain('network');
  });
});

describe('scripts/net-stats.sh (fake docker, tailscale and dig)', () => {
  const script = new URL('../../scripts/net-stats.sh', import.meta.url).pathname;
  function fakes(over = {}) {
    const bin = tmp();
    const write = (name, body) => {
      writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    write(
      'docker',
      over.docker ??
        `case "$*" in
  *"stats/summary"*) echo '{"queries":{"total":500,"blocked":100,"percent_blocked":20.04},"clients":{"active":3}}';;
  *"dns/blocking"*) echo '{"blocking":"disabled"}';;
  *"top_domains"*) echo '{"domains":[{"domain":"ads.test","count":9}]}';;
  *"latest-handshakes"*) printf 'KEY1\\t1000\\nKEY2\\t0\\n';;
  *"transfer"*) printf 'KEY1\\t10\\t20\\nKEY2\\t1\\t2\\n';;
  *"wg show wg0 dump"*) echo PRIVATEKEY; exit 0;;
  "ps --format {{.Names}}") printf 'jellyseerr\\nhostnet\\nok1\\nnocat\\n';;
  "inspect -f {{.HostConfig.NetworkMode}} hostnet") echo host;;
  inspect*) echo bridge;;
  "exec jellyseerr cat /etc/resolv.conf") printf 'nameserver 127.0.0.11\\n# ExtServers: [host(127.0.0.53)]\\n';;
  "exec ok1 cat /etc/resolv.conf") printf 'nameserver 127.0.0.11\\n# ExtServers: [192.168.0.10]\\n';;
  "exec nocat cat /etc/resolv.conf") exit 126;;
  run*) printf '# ExtServers: [host(127.0.0.53) 192.168.0.10]\\n';;
  "image inspect"*) exit 0;;
  *) exit 1;;
esac`
    );
    write('tailscale', over.tailscale ?? `echo '{"Self":{"DNSName":"home-server.tail.ts.net.","HostName":"M17","OS":"linux","TailscaleIPs":["100.1.1.1"]},"Peer":{"k1":{"DNSName":"tab.tail.ts.net.","OS":"android","Online":false,"LastSeen":"2026-12-05T06:00:00Z","TailscaleIPs":["100.2.2.2"],"PublicKey":"nodekey:abc"},"k2":{"DNSName":"","HostName":"laptop","OS":"windows","Online":true,"LastSeen":"0001-01-01T00:00:00Z"}}}'`);
    write('dig', over.dig ?? `for a; do case "$a" in @127.0.0.53) exit 9;; esac; done; exit 0`);
    return bin;
  }
  const run = (mode, bin, data, env = {}) =>
    execFileSync('bash', [script, mode, data], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NS_NOW: '1300', ...env }, encoding: 'utf8' });

  it('fast: Pi-hole, VPN and Tailscale, with no keys or addresses written', () => {
    const bin = fakes();
    const data = tmp();
    run('fast', bin, data);
    const raw = readFileSync(join(data, 'net.json'), 'utf8');
    const j = JSON.parse(raw);
    expect(j.at).toBe(1300);
    expect(j.pihole).toEqual({ queries: 500, blocked: 100, percent: 20, clients: 3, blocking: false, topBlocked: 'ads.test' });
    expect(j.vpn).toEqual({ handshakeAgeS: 300, rx: 11, tx: 22 });
    expect(j.tailscale).toEqual([
      { name: 'home-server', os: 'linux', online: true, lastSeen: null, self: true },
      { name: 'laptop', os: 'windows', online: true, lastSeen: null, self: false },
      { name: 'tab', os: 'android', online: false, lastSeen: '2026-12-05T06:00:00Z', self: false }
    ]);
    expect(raw).not.toMatch(/KEY|nodekey|100\.\d|PRIVATE/);
    expect(existsSync(join(data, 'net.json.tmp'))).toBe(false);
  });

  it('fast: every source failing still writes a file with nulls', () => {
    const bin = fakes({ docker: 'exit 1', tailscale: 'exit 1' });
    const data = tmp();
    run('fast', bin, data);
    expect(JSON.parse(readFileSync(join(data, 'net.json'), 'utf8'))).toEqual({ at: 1300, pihole: null, vpn: null, tailscale: null });
  });

  it('fast: a bad blocking/top answer or a null percent only blanks that field', () => {
    const bin = fakes({
      docker: `case "$*" in
  *"stats/summary"*) echo '{"queries":{"total":7,"blocked":1,"percent_blocked":null},"clients":{"active":"x"}}';;
  *"dns/blocking"*) echo 'Error: not json';;
  *"top_domains"*) echo '{"domains":[{"domain":5}]}';;
  *) exit 1;;
esac`
    });
    const data = tmp();
    run('fast', bin, data);
    expect(JSON.parse(readFileSync(join(data, 'net.json'), 'utf8')).pihole).toEqual({ queries: 7, blocked: 1, percent: null, clients: null, blocking: null, topBlocked: null });
  });

  it('fast: garbage from Pi-hole is null, not a broken file', () => {
    const bin = fakes({ docker: 'echo "<html>oops"' });
    const data = tmp();
    run('fast', bin, data);
    expect(JSON.parse(readFileSync(join(data, 'net.json'), 'utf8')).pihole).toBeNull();
  });

  it('fast: a tunnel that never shook hands has no age', () => {
    const bin = fakes({ docker: `case "$*" in *latest-handshakes*) printf 'K\\t0\\n';; *transfer*) printf 'K\\t0\\t0\\n';; *) exit 1;; esac` });
    const data = tmp();
    run('fast', bin, data);
    expect(JSON.parse(readFileSync(join(data, 'net.json'), 'utf8')).vpn).toEqual({ handshakeAgeS: null, rx: 0, tx: 0 });
  });

  it('dns: flags only containers whose every upstream is a dead loopback; skips host network; helper reads distroless', () => {
    const bin = fakes();
    const data = tmp();
    run('dns', bin, data);
    const j = JSON.parse(readFileSync(join(data, 'stale-dns.json'), 'utf8'));
    expect(j).toEqual({ at: 1300, checked: 3, unreadable: 0, stuck: [{ name: 'jellyseerr', dead: ['127.0.0.53'] }], blind: null });
  });

  it('dns: docker down is reported blind, not "all fine"', () => {
    const bin = fakes({ docker: 'exit 1' });
    const data = tmp();
    run('dns', bin, data);
    expect(JSON.parse(readFileSync(join(data, 'stale-dns.json'), 'utf8'))).toMatchObject({ checked: 0, stuck: [], blind: 'docker ps failed' });
  });

  it('bad usage exits 2', () => {
    expect(() => run('nope', fakes(), tmp())).toThrow();
    expect(() => execFileSync('bash', [script], { encoding: 'utf8', stdio: 'pipe' })).toThrow();
  });
});

describe('activity accepts dns restarts', () => {
  it('round-trips through the file', () => {
    const d = tmp();
    mkdirSync(d, { recursive: true });
    const f = join(d, 'activity.json');
    const a = createActivity(f);
    a.start({ id: 'radarr', name: 'radarr', by: 'dns' })(true);
    expect(createActivity(f).list()[0]).toMatchObject({ id: 'radarr', by: 'dns', result: 'ok' });
  });
});

describe('createNetwork reads the cron files from the data folder', () => {
  it('net.json + stale-dns.json on disk; a broken file is treated as missing', async () => {
    const d = tmp();
    const at = Math.floor(Date.now() / 1000);
    writeFileSync(join(d, 'net.json'), JSON.stringify({ at, pihole: { queries: 7 }, vpn: { handshakeAgeS: 1 }, tailscale: [] }));
    writeFileSync(join(d, 'stale-dns.json'), '{broken');
    const net = createNetwork({
      network: { dns: [{ id: 'p', name: 'P', server: '1.1.1.1' }], upstreamName: 'X', neverRestart: [] },
      dataDir: d,
      docker: {},
      activity: createActivity(null),
      probe: async () => ({ answers: true, upstream: true, ms: 1 })
    });
    await net.refresh();
    expect(net.snapshot()).toMatchObject({ pihole: { queries: 7 }, vpn: { up: true }, devices: [], containers: null, stale: ['containers'] });
  });
});

describe('review fixes', () => {
  const S = [
    { id: 'pihole', name: 'Pi-hole' },
    { id: 'proxy', name: 'DNS proxy' }
  ];
  it('Pi-hole SERVFAIL while the proxy reaches the internet: the Pi-hole -> proxy link is the break', () => {
    const p = buildPath(S, [{ answers: true, upstream: false, ms: 3 }, { answers: true, upstream: true, ms: 20 }], 'Cloudflare');
    expect(p.map((s) => [s.id, s.ok, s.link ?? null])).toEqual([
      ['home', true, null],
      ['pihole', true, null],
      ['proxy', true, false],
      ['upstream', true, null]
    ]);
    expect(verdict(p)).toEqual({ ok: false, text: "Pi-hole can't reach DNS proxy" });
  });
  it('both SERVFAIL: the internet is the break', () => {
    const p = buildPath(S, [{ answers: true, upstream: false, ms: 3 }, { answers: true, upstream: false, ms: 9 }], 'Cloudflare');
    expect(p.some((s) => s.link === false)).toBe(false);
    expect(verdict(p).text).toBe("Cloudflare can't be reached");
  });
  it('Pi-hole reaches the internet: names resolve even if the proxy probe fails upstream', () => {
    const p = buildPath(S, [{ answers: true, upstream: true, ms: 3 }, { answers: true, upstream: false, ms: 9 }], 'Cloudflare');
    expect(verdict(p).ok).toBe(true);
  });
  it('three servers: the break sits right after the first failing one', () => {
    const S3 = [...S, { id: 'third', name: 'Third' }];
    const p = buildPath(S3, [{ answers: true, upstream: false }, { answers: true, upstream: false }, { answers: true, upstream: true }], 'X');
    expect(p.find((s) => s.link === false).id).toBe('proxy');
    expect(verdict(p).text).toBe("Pi-hole can't reach DNS proxy");
  });
  it('a single server answering SERVFAIL: internet unreachable', () => {
    const p = buildPath([S[0]], [{ answers: true, upstream: false }], 'Cloudflare');
    expect(verdict(p).text).toBe("Cloudflare can't be reached");
  });
  it('non-string names are dropped', () => {
    expect(cleanStuck({ at: 1, stuck: [{ name: 5 }, { name: ['a'] }, { name: 'ok' }] }).stuck).toEqual(['ok']);
  });
  it('a batch is capped at 40 and never includes the dashboard itself', async () => {
    const h = harness();
    h.state.files = { net: null, dns: { at: h.at(), stuck: [{ name: 'wall-dashboard' }, ...Array.from({ length: 60 }, (_, i) => ({ name: `c${i}` }))] } };
    await h.net.refresh();
    const r = h.net.restartStuck();
    expect(r.names).toHaveLength(40);
    expect(r.names).not.toContain('wall-dashboard');
    await r.done;
  });
});
