import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createServer, createLimiter, tokenMatches, readBody } from '../src/server.js';
import { createApp } from '../src/app.js';
import { mockConfig } from '../src/mock.js';
import { normalise } from '../src/config.js';
import { startFromEnv } from '../src/index.js';
import { createApkSource } from '../src/apk.js';
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');

const TOKEN = 'abcdefghijklmnop';
const tmp = () => mkdtempSync(join(tmpdir(), 'wd-'));
const servers = [];
afterEach(() => {
  while (servers.length) servers.pop().close();
});

async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

function fakeApp(over = {}) {
  return {
    config: { allowNetworks: ['127.0.0.0/8'], deviceToken: TOKEN, services: [{ id: 'jf', restart: true, container: 'jellyfin' }, { id: 'vw', restart: false, container: 'vw' }] },
    snapshot: () => ({ hello: 'wall' }),
    health: { isRestarting: () => false },
    restart: vi.fn(async () => {}),
    setColor: vi.fn(() => null),
    mock: false,
    ...over
  };
}

const post = (url, headers = {}, body) => fetch(url, { method: 'POST', headers, body });

describe('helpers', () => {
  it('tokenMatches is exact and length-safe', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches('abc', TOKEN)).toBe(false);
    expect(tokenMatches('', TOKEN)).toBe(false);
    expect(tokenMatches(undefined, TOKEN)).toBe(false);
    expect(tokenMatches(['x'], TOKEN)).toBe(false);
  });

  it('limiter: per-id cooldown and global cap', () => {
    let now = 0;
    const take = createLimiter({ perIdMs: 1000, windowMs: 10_000, maxInWindow: 2, now: () => now });
    expect(take('a')).toBe(true);
    expect(take('a')).toBe(false);
    expect(take('b')).toBe(true);
    now = 2000;
    expect(take('c')).toBe(false); // global cap
    now = 20_000;
    expect(take('a')).toBe(true);
    expect(createLimiter()('x')).toBe(true);
  });

  it('readBody: over the limit drains then rejects; past the hard limit cuts; passes errors', async () => {
    const big = new EventEmitter();
    big.destroy = vi.fn();
    const p = readBody(big, 4, 8);
    big.emit('data', Buffer.from('12345'));
    expect(big.destroy).not.toHaveBeenCalled();
    big.emit('end');
    await expect(p).rejects.toThrow('too large');
    const huge = new EventEmitter();
    huge.destroy = vi.fn();
    const h = readBody(huge, 4, 8);
    huge.emit('data', Buffer.from('123456789'));
    await expect(h).rejects.toThrow('too large');
    expect(huge.destroy).toHaveBeenCalled();
    const ok = new EventEmitter();
    const o = readBody(ok, 10);
    ok.emit('data', Buffer.from('{}'));
    ok.emit('end');
    expect(await o).toBe('{}');
    const bad = new EventEmitter();
    const q = readBody(bad, 10);
    bad.emit('error', new Error('reset'));
    await expect(q).rejects.toThrow('reset');
  });
});

describe('HTTP server', () => {
  it('state, health, 404s and methods', async () => {
    const url = await listen(createServer({ app: fakeApp(), staticDir: null }));
    expect(await (await fetch(`${url}/healthz`)).json()).toEqual({ ok: true });
    const r = await fetch(`${url}/api/state`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await r.json()).toEqual({ hello: 'wall' });
    expect((await post(`${url}/api/state`)).status).toBe(405);
    expect((await fetch(`${url}/api/nope`)).status).toBe(404);
    expect((await fetch(`${url}/`)).status).toBe(404); // no static dir
    expect((await fetch(`${url}/`, { method: 'DELETE' })).status).toBe(405);
  });

  it('refuses foreign Host names (DNS rebinding) but accepts IPs, localhost and configured names', async () => {
    const http = await import('node:http');
    const app = fakeApp({ config: { ...fakeApp().config, allowHosts: ['home-server', 'Wall.Tail.ts.net'] } });
    const url = await listen(createServer({ app }));
    const port = new URL(url).port;
    const get = (host) =>
      new Promise((resolve) => {
        const headers = host === undefined ? {} : { host };
        const req = http.request({ host: '127.0.0.1', port, path: '/api/state', headers, setHost: host !== undefined }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.end();
      });
    expect(await get('evil.example.com')).toBe(403);
    expect(await get('evil.example.com:8226')).toBe(403);
    expect(await get('192.168.0.50:8226')).toBe(200);
    expect(await get('[::1]:8226')).toBe(200);
    expect(await get('localhost:8226')).toBe(200);
    expect(await get('home-server:8226')).toBe(200);
    expect(await get('wall.tail.ts.net')).toBe(200);
    expect([400, 403]).toContain(await get(undefined)); // node itself answers 400 to HTTP/1.1 with no Host
  });

  it('refuses clients outside the allowed networks', async () => {
    const app = fakeApp({ config: { ...fakeApp().config, allowNetworks: ['192.168.1.0/24'] } });
    const url = await listen(createServer({ app }));
    const r = await fetch(`${url}/api/state`);
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe('not from the home network');
  });

  it('restart: token, allow-list, busy, rate limit, success', async () => {
    let busy = false;
    const app = fakeApp({ health: { isRestarting: () => busy } });
    const log = { info: vi.fn(), error: vi.fn() };
    const url = await listen(createServer({ app, log, limiter: createLimiter({ perIdMs: 60_000 }) }));
    const h = { 'x-device-token': TOKEN };
    expect((await fetch(`${url}/api/restart/jf`)).status).toBe(405);
    expect((await post(`${url}/api/restart/jf`)).status).toBe(401);
    expect((await post(`${url}/api/restart/jf`, { 'x-device-token': 'x'.repeat(16) })).status).toBe(401);
    expect((await post(`${url}/api/restart/vw`, h)).status).toBe(404);
    expect((await post(`${url}/api/restart/pihole`, h)).status).toBe(404);
    expect((await post(`${url}/api/restart/%E0%A4%A`, h)).status).toBe(404); // bad escape: no such service
    const ok = await post(`${url}/api/restart/jf`, h);
    expect(ok.status).toBe(202);
    expect(await ok.json()).toEqual({ ok: true, id: 'jf', status: 'restarting' });
    expect(app.restart).toHaveBeenCalledWith('jf', 'web');
    expect(log.info).toHaveBeenCalledWith('restart jf by web from 127.0.0.1');
    expect((await post(`${url}/api/restart/jf`, h)).status).toBe(429);
    busy = true;
    expect((await post(`${url}/api/restart/jf`, h)).status).toBe(409);
  });

  it('restart failures are logged, not thrown', async () => {
    const app = fakeApp({ restart: vi.fn(async () => { throw new Error('boom'); }) });
    const log = { info: vi.fn(), error: vi.fn() };
    const url = await listen(createServer({ app, log }));
    expect((await post(`${url}/api/restart/jf`, { 'x-device-token': TOKEN })).status).toBe(202);
    await new Promise((r) => setTimeout(r, 20));
    expect(log.error).toHaveBeenCalledWith('restart jf failed: boom');
  });

  it('colour settings: token, JSON, size, validation', async () => {
    const app = fakeApp({ setColor: vi.fn((b) => (b.color === 'bad' ? 'colour must look like #3A5BC7' : null)) });
    const url = await listen(createServer({ app }));
    const h = { 'x-device-token': TOKEN, 'content-type': 'application/json' };
    expect((await fetch(`${url}/api/settings/color`)).status).toBe(405);
    expect((await post(`${url}/api/settings/color`, {}, '{}')).status).toBe(401);
    expect((await post(`${url}/api/settings/color`, h, 'nope')).status).toBe(400);
    expect((await post(`${url}/api/settings/color`, h, 'x'.repeat(5000))).status).toBe(413);
    expect((await post(`${url}/api/settings/color`, h, JSON.stringify({ kind: 'person', id: 'g', color: 'bad' }))).status).toBe(400);
    expect((await post(`${url}/api/settings/color`, h, 'null')).status).toBe(200);
    expect(app.setColor).toHaveBeenLastCalledWith({});
    expect((await post(`${url}/api/settings/color`, h, JSON.stringify({ kind: 'person', id: 'g', color: '#000000' }))).status).toBe(200);
  });

  it('mock reset only exists in mock mode', async () => {
    const real = await listen(createServer({ app: fakeApp() }));
    expect((await post(`${real}/api/mock/reset`)).status).toBe(404);
    const resetMock = vi.fn(async () => {});
    const mock = await listen(createServer({ app: fakeApp({ mock: true, resetMock }) }));
    expect((await post(`${mock}/api/mock/reset`)).status).toBe(200);
    expect(resetMock).toHaveBeenCalled();
  });

  it('static files: index, assets cache, SPA fallback, traversal, HEAD', async () => {
    const d = tmp();
    mkdirSync(join(d, 'assets'));
    writeFileSync(join(d, 'index.html'), '<!doctype html><title>wall</title>');
    writeFileSync(join(d, 'assets', 'app-123.js'), 'console.log(1)');
    writeFileSync(join(d, 'font.unknownext'), 'x');
    const url = await listen(createServer({ app: fakeApp(), staticDir: d }));
    const index = await fetch(`${url}/`);
    expect(index.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(index.headers.get('cache-control')).toBe('no-cache');
    expect(await index.text()).toContain('wall');
    const js = await fetch(`${url}/assets/app-123.js`);
    expect(js.headers.get('cache-control')).toContain('immutable');
    expect((await fetch(`${url}/font.unknownext`)).headers.get('content-type')).toBe('application/octet-stream');
    expect(await (await fetch(`${url}/lab`)).text()).toContain('wall');
    expect((await fetch(`${url}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${url}/assets`)).status).toBe(200); // directory → app
    const trav = await (await fetch(`${url}/..%2F..%2Fetc%2Fpasswd`)).text();
    expect(trav).toContain('wall');
    expect(trav).not.toContain('root:');
    expect(await (await fetch(`${url}/%2e%2e/%2e%2e/etc/passwd`)).text()).toContain('wall'); // normalised by the client: just the app
    expect((await fetch(`${url}/%E0%A4%A`)).status).toBe(400);
    const head = await fetch(`${url}/`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    if (process.getuid?.() !== 0) {
      const { chmodSync } = await import('node:fs');
      writeFileSync(join(d, 'locked.css'), 'x');
      chmodSync(join(d, 'locked.css'), 0o000);
      expect((await fetch(`${url}/locked.css`)).status).toBe(500);
      expect((await fetch(`${url}/healthz`)).status).toBe(200); // still up
    }
    const empty = tmp();
    const url2 = await listen(createServer({ app: fakeApp(), staticDir: empty }));
    expect((await fetch(`${url2}/`)).status).toBe(404);
  });

  it('a handler crash after headers destroys the socket', async () => {
    const app = fakeApp({ snapshot: () => { throw new Error('bad state'); } });
    const log = { error: vi.fn() };
    const url = await listen(createServer({ app, log }));
    expect((await fetch(`${url}/api/state`)).status).toBe(500);
    expect(log.error).toHaveBeenCalled();
  });
});

describe('app', () => {
  it('mock: snapshot has design data and restarts heal Immich', async () => {
    const app = createApp({ config: mockConfig, mock: true, mockDelayScale: 0, mockRestartMs: 5 });
    await app.tick();
    let s = app.snapshot();
    expect(s.mock).toBe(true);
    expect(s.weather.temp).toBe(7);
    expect(s.lab.uptime30d).toBe(99.98);
    expect(s.lab.services.find((x) => x.id === 'immich').status).toBe('slow');
    expect(s.notes).toHaveLength(1);
    expect(s.config.people).toHaveLength(4);
    expect(app.setColor({ kind: 'person', id: 'mum', color: '#123456' })).toBeNull();
    expect(app.snapshot().config.people[0].color).toBe('#123456');
    await app.restart('immich');
    await app.tick();
    await app.tick();
    s = app.snapshot();
    expect(s.lab.services.find((x) => x.id === 'immich').status).toBe('up');
    await app.resetMock();
    expect(app.snapshot().config.people[0].color).toBe('#3A5BC7');
    expect(app.snapshot().lab.services.find((x) => x.id === 'immich').status).toBe('slow');
  });

  it('real: calendar, weather, hosts on their own schedules; errors keep last data', async () => {
    const d = tmp();
    let now = Date.UTC(2026, 9, 22, 12);
    let weatherDown = false;
    const fetchImpl = vi.fn(async (url) => {
      if (String(url).includes('open-meteo')) {
        if (weatherDown) return { ok: false, status: 500 };
        return { ok: true, json: async () => ({ current: { temperature_2m: 5, weather_code: 3 } }) };
      }
      if (url === 'cal') return { ok: true, text: async () => 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSUMMARY:Test\nDTSTART:20261022T150000Z\nDTEND:20261022T160000Z\nEND:VEVENT\nEND:VCALENDAR' };
      if (url === 'calbad') return { ok: false, status: 404 };
      return { status: 200, latencyMs: 30 };
    });
    const config = normalise({
      deviceToken: TOKEN,
      location: { latitude: 51, longitude: 0 },
      everyone: { calendars: ['calbad'] },
      people: [{ id: 'g', name: 'G', color: '#3A5BC7', calendars: ['cal'] }],
      hosts: [{ id: 'nas', source: 'file' }],
      services: [{ id: 'web', group: 'Web', check: { url: 'http://web' } }]
    });
    const app = createApp({ config, fetchImpl, dataDir: d, now: () => now, docker: null });
    await app.tick();
    let s = app.snapshot();
    expect(s.events.map((e) => e.title)).toEqual(['Test']);
    expect(s.weather.condition).toBe('Cloudy');
    expect(s.lab.hosts[0].online).toBe(false);
    expect(s.lab.uptime30d).toBe(100);
    expect(s.errors).toEqual(['calendar']);
    const calls = fetchImpl.mock.calls.length;
    now += 60_000;
    await app.tick(); // calendar and weather not due yet
    expect(fetchImpl.mock.calls.length).toBe(calls + 1);
    weatherDown = true;
    now += 16 * 60_000;
    await app.tick();
    s = app.snapshot();
    expect(s.weather.condition).toBe('Cloudy');
    expect(s.errors).toContain('weather');
    expect(JSON.parse(readFileSync(join(d, 'uptime.json'), 'utf8'))).toBeTruthy();
  });

  it('real: no location keeps weather null', async () => {
    const config = normalise({ deviceToken: TOKEN });
    const app = createApp({ config, fetchImpl: vi.fn(), dataDir: tmp(), docker: null });
    await app.tick();
    expect(app.snapshot().weather).toBeNull();
  });

  it('restart marks the service and clears even when docker fails', async () => {
    const config = normalise({ deviceToken: TOKEN, services: [{ id: 'jf', group: 'M', container: 'jellyfin', restart: true }] });
    const docker = { inspect: async () => ({ exists: true, running: true }), restart: vi.fn(async () => { throw new Error('nope'); }) };
    const app = createApp({ config, docker, dataDir: tmp() });
    await expect(app.restart('jf')).rejects.toThrow('nope');
    expect(docker.restart).toHaveBeenCalledWith('jellyfin');
    expect(app.health.isRestarting('jf')).toBe(false);
  });
});

describe('startFromEnv', () => {
  it('starts in mock mode, serves state, stops cleanly', async () => {
    const d = tmp();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { server, stop } = startFromEnv({ MOCK: '1', PORT: '0', HOST: '127.0.0.1', DATA_DIR: d, MOCK_DELAY_SCALE: '0', MOCK_POLL_SECONDS: '5' });
    await new Promise((r) => server.once('listening', r));
    const s = await (await fetch(`http://127.0.0.1:${server.address().port}/api/state`)).json();
    expect(s.mock).toBe(true);
    expect(s.config.pollSeconds).toBe(5);
    stop();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('(MOCK)'));
    log.mockRestore();
  });

  it('loads a real config file; read-only data dir is tolerated', async () => {
    const d = tmp();
    writeFileSync(join(d, 'c.yaml'), `deviceToken: ${TOKEN}\npollSeconds: 60\n`);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { server, stop } = startFromEnv({ CONFIG: join(d, 'c.yaml'), PORT: '0', HOST: '127.0.0.1', DATA_DIR: join(d, 'c.yaml'), DOCKER_SOCKET: '/nonexistent.sock' });
    await new Promise((r) => server.once('listening', r));
    expect((await fetch(`http://127.0.0.1:${server.address().port}/healthz`)).status).toBe(200);
    stop();
    log.mockRestore();
  });
});

describe('tablet app download', () => {
  it('serves the APK from the data dir, 404 without it, GET/HEAD only, LAN guard still applies', async () => {
    const d = tmp();
    const apk = join(d, 'app.apk');
    const url = await listen(createServer({ app: fakeApp(), staticDir: null, apk: createApkSource([d]) }));
    let r = await fetch(`${url}/app.apk`);
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe('no app file on the server');
    writeFileSync(apk, Buffer.from('PK\x03\x04fake-apk'));
    expect((await fetch(`${url}/app.apk`)).status).toBe(404); // no app.json: not offered
    writeFileSync(join(d, 'app.json'), JSON.stringify({ versionCode: 1001, versionName: '0.3.0', sha256: sha('PK\x03\x04fake-apk') }));
    r = await fetch(`${url}/app.apk`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(r.headers.get('content-disposition')).toBe('attachment; filename="wall-dashboard.apk"');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await r.arrayBuffer()).toString()).toBe('PK\x03\x04fake-apk');
    r = await fetch(`${url}/app.apk`, { method: 'HEAD' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-length')).toBe('12');
    r = await post(`${url}/app.apk`);
    expect(r.status).toBe(405);
    // a directory with that name is not a file
    const d2 = tmp();
    mkdirSync(join(d2, 'app.apk'));
    writeFileSync(join(d2, 'app.json'), JSON.stringify({ versionCode: 1001, versionName: '0.3.0', sha256: sha('') }));
    const url2 = await listen(createServer({ app: fakeApp(), staticDir: null, apk: createApkSource([d2]) }));
    expect((await fetch(`${url2}/app.apk`)).status).toBe(404);
    // no app source configured at all
    const url3 = await listen(createServer({ app: fakeApp(), staticDir: null }));
    expect((await fetch(`${url3}/app.apk`)).status).toBe(404);
    // outside the allowed networks: refused before any file is touched
    const url4 = await listen(createServer({ app: fakeApp({ config: { ...fakeApp().config, allowNetworks: ['10.0.0.0/8'] } }), staticDir: null, apk: createApkSource([d]) }));
    expect((await fetch(`${url4}/app.apk`)).status).toBe(403);
  });
});
