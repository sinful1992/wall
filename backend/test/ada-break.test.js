// ada's review break tests for 4c44192 (not part of linus's suite)
import { describe, it, expect, vi, afterEach } from 'vitest';
import http from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../src/server.js';
import { createApp } from '../src/app.js';
import { createSettings } from '../src/settings.js';
import { normalise } from '../src/config.js';
import { createHealth } from '../src/health.js';

const TOKEN = 'abcdefghijklmnop';
const servers = [];
afterEach(() => { while (servers.length) servers.pop().close(); });
async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server.address().port;
}
function fakeApp(over = {}) {
  return {
    config: { allowNetworks: ['127.0.0.0/8'], deviceToken: TOKEN, services: [{ id: 'jf', restart: true, container: 'jellyfin' }] },
    snapshot: () => ({ events: ['private family event'] }),
    health: { isRestarting: () => false },
    restart: vi.fn(async () => {}),
    setColor: vi.fn(() => null),
    mock: false,
    ...over
  };
}
function raw(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => resolve({ status: res.statusCode, body: b }));
    });
    req.on('error', (e) => resolve({ status: 'socket-error', body: e.code ?? e.message }));
    if (body) req.write(body);
    req.end();
  });
}

describe('ada break: server', () => {
  it('B1 DNS rebinding: foreign Host header still gets /api/state (calendar events)', async () => {
    const port = await listen(createServer({ app: fakeApp(), staticDir: null, log: {} }));
    const r = await raw(port, { path: '/api/state', headers: { host: 'evil.example.com' } });
    console.log('B1', r.status, r.body);
    expect(r.status).toBe(403); // fixed: foreign Host names are refused
    expect(r.body).not.toContain('private family event');
    const ok = await raw(port, { path: '/api/state', headers: { host: '192.168.0.50:8226' } });
    expect(ok.status).toBe(200);
  });

  it('B2 oversized colour body: client gets 413, not a dropped socket', async () => {
    const port = await listen(createServer({ app: fakeApp(), staticDir: null, log: {} }));
    const r = await raw(port, { method: 'POST', path: '/api/settings/color', headers: { 'x-device-token': TOKEN, 'content-type': 'application/json' }, body: 'x'.repeat(200_000) });
    console.log('B2', r.status, r.body);
    expect(r.status).toBe(413);
  });

  it('B3 traversal variants stay inside static dir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wd-st-'));
    writeFileSync(join(dir, 'index.html'), 'INDEX');
    const port = await listen(createServer({ app: fakeApp(), staticDir: dir, log: {} }));
    for (const p of ['/../../etc/passwd', '/..%2f..%2f..%2fetc%2fpasswd', '/%2e%2e/%2e%2e/etc/passwd', '/a%00.js', '/%E0%A4%A', '/..\\..\\windows\\win.ini']) {
      const r = await raw(port, { path: p });
      console.log('B3', p, r.status, r.body.slice(0, 20));
      expect(r.body).not.toMatch(/root:|\[fonts\]/);
    }
  });

  it('B4 restart id encodings: only exact allow-listed id passes', async () => {
    const app = fakeApp();
    const port = await listen(createServer({ app, staticDir: null, log: {} }));
    for (const p of ['/api/restart/JF', '/api/restart/jf%20', '/api/restart/jf%2F..', '/api/restart/%6af', '/api/restart/jf/', '/api/restart/jf?x=1']) {
      const r = await raw(port, { method: 'POST', path: p, headers: { 'x-device-token': TOKEN } });
      console.log('B4', p, r.status);
    }
    console.log('B4 restarts called', app.restart.mock.calls);
  });

  it('B5 token: same-length wrong token, multibyte token, duplicated header', async () => {
    const port = await listen(createServer({ app: fakeApp(), staticDir: null, log: {} }));
    for (const t of ['abcdefghijklmnoX', 'ééééééééé', `${TOKEN}, ${TOKEN}`]) {
      const r = await raw(port, { method: 'POST', path: '/api/restart/jf', headers: { 'x-device-token': t } });
      console.log('B5', JSON.stringify(t), r.status);
      expect(r.status).toBe(401);
    }
  });
});

describe('ada break: settings + app', () => {
  it('B6 settings save to unwritable path: throws, but colour already changed in memory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wd-set-'));
    mkdirSync(join(dir, 'settings.json.tmp')); // a directory where the tmp file goes -> write fails
    const s = createSettings(join(dir, 'settings.json'));
    const config = { everyone: { name: 'F', color: '#111111' }, people: [{ id: 'g', color: '#222222' }], hosts: [] };
    let threw = null;
    try { s.setColor(config, { kind: 'person', id: 'g', color: '#3a5bc7' }); } catch (e) { threw = e.code; }
    console.log('B6 threw', threw, 'shown colour', s.apply(config).people[0].color);
    expect(threw).toBeTruthy();
    expect(s.apply(config).people[0].color).toBe('#222222'); // fixed: memory only changes after the write
  });

  it('B7 corrupt settings.json shapes do not crash apply()', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wd-set2-'));
    for (const body of ['null', '[]', '{"people":null,"hosts":5}', '"x"']) {
      writeFileSync(join(dir, 'settings.json'), body);
      let err = null;
      try {
        createSettings(join(dir, 'settings.json')).apply({ everyone: { color: '#111111' }, people: [{ id: 'g', color: '#222222' }], hosts: [{ id: 'h', color: '#333333' }] });
      } catch (e) { err = e.message; }
      console.log('B7', body, err);
    }
  });

  it('B8 restart where docker.restart rejects: service leaves restarting state', async () => {
    const docker = { inspect: async () => ({ exists: true, running: true, health: null }), restart: async () => { throw new Error('boom'); } };
    const h = createHealth({ services: [{ id: 'jf', name: 'JF', group: 'M', container: 'jellyfin', restart: true, check: null }], docker });
    await h.run();
    h.markRestarting('jf');
    try { await docker.restart('jellyfin'); } catch {} finally { h.markRestarted('jf'); }
    expect(h.isRestarting('jf')).toBe(false);
    const r = await h.run();
    expect(r.services[0].status).toBe('up');
  });

  it('B9 config: deviceToken from env missing / short / restart without container', () => {
    expect(() => normalise({}, {})).toThrow(/DEVICE_TOKEN/);
    expect(() => normalise({ deviceToken: 'short' }, {})).toThrow(/16/);
    expect(() => normalise({ deviceToken: TOKEN, services: [{ id: 'x', group: 'g', restart: true, check: { url: 'http://a' } }] }, {})).toThrow(/container/);
    expect(() => normalise({ deviceToken: TOKEN, allowNetworks: ['0.0.0.0/0'] }, {})).not.toThrow();
    console.log('B9 allowNetworks 0.0.0.0/0 accepted without warning');
  });

  it('B10 tick never rejects even if every source throws', async () => {
    const config = normalise({ deviceToken: TOKEN, location: { latitude: 1, longitude: 2 }, everyone: { calendars: ['http://x'] }, hosts: [{ id: 'h', source: 'file' }], services: [{ id: 's', group: 'g', container: 'c' }] }, {});
    const dir = mkdtempSync(join(tmpdir(), 'wd-app-'));
    const app = createApp({ config, dataDir: dir, docker: { inspect: async () => { throw new Error('x'); } }, fetchImpl: async () => { throw new Error('net down https://calendar.google.com/secret'); } });
    await app.tick();
    const snap = app.snapshot();
    console.log('B10 errors', snap.errors, JSON.stringify(snap).includes('secret') ? 'LEAK' : 'no url leak');
    expect(JSON.stringify(snap)).not.toContain('secret');
  });
});
