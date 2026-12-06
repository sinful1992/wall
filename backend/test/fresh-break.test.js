// Break tests against the deployment contract. A failing test = a real contract defect.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import ical from 'node-ical';
import { createServer } from '../src/server.js';
import { createAllow, parseCidr, cleanIp } from '../src/net.js';
import { createDocker } from '../src/docker.js';
import { createSettings } from '../src/settings.js';
import { createCalendarSource } from '../src/calendar.js';

const TOKEN = 'abcdefghijklmnop';
const tmp = () => mkdtempSync(join(tmpdir(), 'wdf-'));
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
    config: {
      allowNetworks: ['127.0.0.0/8'],
      deviceToken: TOKEN,
      services: [
        { id: 'jf', restart: true, container: 'jellyfin' },
        { id: 'vw', restart: false, container: 'vaultwarden' }
      ]
    },
    snapshot: () => ({ hello: 'wall' }),
    health: { isRestarting: () => false },
    restart: vi.fn(async () => {}),
    setColor: vi.fn(() => null),
    mock: false,
    ...over
  };
}

describe('F1 IP allow-list', () => {
  const allow = createAllow(['127.0.0.0/8', '::1/128', '10.0.0.0/8', '192.168.0.0/16', '100.64.0.0/10', 'fd7a:115c:a1e0::/48']);

  it('F1a mapped / zoned / odd IPv6 forms of outside addresses stay out', () => {
    for (const a of ['::ffff:8.8.8.8', '::FFFF:8.8.8.8', '::ffff:808:808', '::8.8.8.8', '64:ff9b::808:808', '2002:0a00:0001::1', '::ffff:0:8.8.8.8', '8.8.8.8%eth0', '0:0:0:0:0:ffff:808:808', '', 'localhost', '127.1', '0x7f.0.0.1', '010.0.0.1', '::', '::2'])
      expect(allow(a), a).toBe(false);
  });

  it('F1b real LAN/Tailscale forms are let in', () => {
    for (const a of ['::ffff:192.168.1.5', '::ffff:10.1.2.3', '::1', '0:0:0:0:0:0:0:1', 'fe80::1%eth0'.replace('fe80::1', '::1'), '100.100.1.2', 'fd7a:115c:a1e0:ab12::1'])
      expect(allow(a), a).toBe(true);
    expect(cleanIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
  });

  it('F1c odd CIDR text must be rejected, not widened (e.g. "192.168.1.0/" -> /0 = whole internet)', () => {
    // Fail-closed contract: a typo in allowNetworks must throw at start, never allow everyone.
    for (const bad of ['192.168.1.0/', '192.168.1.0/ ', '192.168.1.0/0x18', '192.168.1.0/24/8', 'fd7a:115c:a1e0::/']) {
      let net = null;
      try {
        net = parseCidr(bad);
      } catch {
        /* rejected: good */
      }
      if (net) expect(createAllow([bad])(bad.includes(':') ? '2001:db8::1' : '8.8.8.8'), `"${bad}" lets the internet in`).toBe(false);
    }
  });

  it('F1d server: outside address over the socket gets 403 on every route', async () => {
    const url = await listen(createServer({ app: fakeApp({ config: { ...fakeApp().config, allowNetworks: ['10.0.0.0/8'] } }), staticDir: null }));
    for (const p of ['/healthz', '/api/state', '/api/restart/jf', '/api/settings/color', '/'])
      expect((await fetch(url + p, { method: p.includes('restart') || p.includes('color') ? 'POST' : 'GET', headers: { 'x-device-token': TOKEN, 'x-forwarded-for': '10.0.0.1' } })).status, p).toBe(403);
  });
});

describe('F2 restart route', () => {
  it('F2a id tricks never reach app.restart with anything but an allow-listed id', async () => {
    const app = fakeApp();
    const url = await listen(createServer({ app, staticDir: null }));
    const ids = ['vw', 'JF', 'jf%20', 'jf%00', '%6Af', 'jf%2F..%2Fvw', '__proto__', 'constructor', 'hasOwnProperty', '..', 'jf?x=1', 'jellyfin'];
    const statuses = [];
    for (const id of ids) statuses.push((await fetch(`${url}/api/restart/${id}`, { method: 'POST', headers: { 'x-device-token': TOKEN } })).status);
    // '%6Af' decodes to 'jf' and 'jf?x=1' is path 'jf' + query: both are the real allow-listed id (fine).
    for (const call of app.restart.mock.calls) expect(call[0]).toBe('jf');
    expect(statuses[0]).toBe(404);
  });

  it('F2b malformed percent-encoding is a clean 4xx/5xx, server stays up', async () => {
    const url = await listen(createServer({ app: fakeApp(), staticDir: null, log: { error() {}, info() {} } }));
    const r = await fetch(`${url}/api/restart/%E0%A4%A`, { method: 'POST', headers: { 'x-device-token': TOKEN } });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect((await fetch(`${url}/healthz`)).status).toBe(200);
  });

  it('F2c token edge cases: no token, wrong case, longer, shorter, mojibake, space, duplicated header', async () => {
    const app = fakeApp();
    const url = await listen(createServer({ app, staticDir: null }));
    // (leading/trailing spaces are stripped by HTTP itself, so ' '+TOKEN is the real token: not tested)
    for (const t of [undefined, TOKEN.toUpperCase(), `${TOKEN}x`, 'Ã©'.repeat(8), TOKEN.slice(0, 15), `${TOKEN.slice(0, 8)} ${TOKEN.slice(9)}`]) {
      const headers = t === undefined ? {} : { 'x-device-token': t };
      expect((await fetch(`${url}/api/restart/jf`, { method: 'POST', headers })).status).toBe(401);
      expect((await fetch(`${url}/api/settings/color`, { method: 'POST', headers, body: '{}' })).status).toBe(401);
    }
    // two headers -> node joins "a, b": must not match
    const raw = await new Promise((res) => {
      const req = http.request(`${url}/api/restart/jf`, { method: 'POST', headers: [['x-device-token', TOKEN], ['x-device-token', TOKEN]].flat() }, (r) => res(r.statusCode));
      req.end();
    }).catch(() => 401);
    expect([400, 401]).toContain(raw); // never 202
    expect(app.restart).not.toHaveBeenCalled();
  });
});

describe('F3 docker socket', () => {
  it('F3a only GET /containers/<name>/json and POST /containers/<name>/restart are sent; bad names never sent', async () => {
    const sent = [];
    const request = (opts, cb) => {
      sent.push(`${opts.method} ${opts.path}`);
      return { on() {}, end() { cb({ statusCode: 404, setEncoding() {}, on(e, f) { if (e === 'end') f(); } }); } };
    };
    const d = createDocker({ request });
    await d.inspect('jellyfin');
    await expect(d.restart('jellyfin')).rejects.toThrow();
    for (const bad of ['../../v1.47/containers/create', 'a/../../images', 'a?force=1', 'a#x', 'a b', '', null, undefined, '.hidden', '-x', 'a%2F..', 'a\r\nX: y', 'x'.repeat(200)]) {
      await expect(d.inspect(bad)).rejects.toThrow(/bad container name/);
      await expect(d.restart(bad)).rejects.toThrow(/bad container name/);
    }
    expect(sent).toEqual(['GET /containers/jellyfin/json', 'POST /containers/jellyfin/restart?t=20']);
  });

  it('F3b docker dropping the connection mid-reply rejects (does not crash or hang)', async () => {
    const sock = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' });
      res.write('{"State":');
      setTimeout(() => res.socket.destroy(), 50);
    });
    const port = await new Promise((r) => sock.listen(0, '127.0.0.1', () => r(sock.address().port)));
    servers.push(sock);
    const request = (opts, cb) => http.request({ ...opts, socketPath: undefined, host: '127.0.0.1', port }, cb);
    const d = createDocker({ request });
    const outcome = await Promise.race([
      d.inspect('jellyfin').then(
        () => 'resolved',
        (e) => `rejected: ${e.message}`
      ),
      new Promise((r) => setTimeout(() => r('HANG (no settle in 3 s)'), 3000))
    ]);
    expect(outcome).toMatch(/^rejected/);
  });
});

describe('F4 settings', () => {
  const config = { everyone: { name: 'E', color: '#000000' }, people: [{ id: 'amy', color: '#111111' }], hosts: [{ id: 'nas', color: '#222222' }] };

  it('F4a prototype-ish ids and kinds are refused', () => {
    const s = createSettings(null);
    for (const body of [
      { kind: 'person', id: '__proto__', color: '#123456' },
      { kind: 'host', id: 'constructor', color: '#123456' },
      { kind: '__proto__', id: 'amy', color: '#123456' },
      { kind: 'person', id: 'amy', color: '#12345G' },
      { kind: 'person', id: 'amy', color: '#123456\n' },
      { kind: 'person', id: 'amy', color: 'red;background:url(x)' },
      { kind: 'person', id: 'amy', color: ['#123456', '#654321'] }
    ])
      expect(s.setColor(config, body), JSON.stringify(body)).not.toBeNull();
    expect({}.polluted).toBeUndefined();
    expect(s.apply(config).people[0].color).toBe('#111111');
  });

  it('F4b corrupt settings.json shape: colour save must not throw (string "people")', () => {
    const dir = tmp();
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ people: 'oops', hosts: 7, everyone: { not: 'a colour' } }));
    const s = createSettings(file);
    let threw = null;
    try {
      s.setColor(config, { kind: 'person', id: 'amy', color: '#123456' });
    } catch (e) {
      threw = e.message;
    }
    expect(threw, 'setColor threw on hand-damaged settings.json').toBeNull();
  });

  it('F4c corrupt settings.json: snapshot colours stay #RRGGBB strings', () => {
    const dir = tmp();
    const file = join(dir, 'settings.json');
    writeFileSync(file, JSON.stringify({ people: { amy: 42 }, hosts: {}, everyone: { not: 'a colour' } }));
    const look = createSettings(file).apply(config);
    expect(typeof look.everyone.color).toBe('string');
    expect(typeof look.people[0].color).toBe('string');
  });

  it('F4d body edge cases on POST /api/settings/color give 4xx, never 500', async () => {
    const app = fakeApp({ setColor: (b) => createSettings(null).setColor(config, b) });
    const url = await listen(createServer({ app, staticDir: null, log: { error() {}, info() {} } }));
    for (const body of ['null', '"x"', '5', '[]', 'true', '{"__proto__":{"kind":"everyone","color":"#123456"}}', '', '{', 'x'.repeat(5000)]) {
      const r = await fetch(`${url}/api/settings/color`, { method: 'POST', headers: { 'x-device-token': TOKEN, 'content-type': 'application/json' }, body }).catch(() => ({ status: 'socket dropped' }));
      if (r.status !== 'socket dropped') expect([400, 413], body.slice(0, 40)).toContain(r.status);
    }
    expect({}.kind).toBeUndefined();
  });
});

describe('F5 static files', () => {
  it('F5a traversal variants stay inside the static dir', async () => {
    const root = tmp();
    const dist = join(root, 'dist');
    mkdirSync(join(dist, 'assets'), { recursive: true });
    writeFileSync(join(dist, 'index.html'), 'APP');
    writeFileSync(join(root, 'secret.json'), 'SECRET');
    const url = await listen(createServer({ app: fakeApp(), staticDir: dist }));
    const port = new URL(url).port;
    for (const p of ['/../secret.json', '/%2e%2e/secret.json', '/assets/%2e%2e%2f%2e%2e%2fsecret.json', '/..%5csecret.json', '/assets/..%5c..%5csecret.json', '/%252e%252e/secret.json', '/secret.json%00.html', '//../secret.json', '/assets/....//....//secret.json']) {
      const body = await new Promise((res) => {
        const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (r) => {
          let b = '';
          r.on('data', (c) => (b += c));
          r.on('end', () => res(b));
        });
        req.on('error', () => res(''));
        req.end();
      });
      expect(body, p).not.toContain('SECRET');
    }
  });

  it('F5b a static file that stats fine but cannot be read must not kill the process', async () => {
    const root = tmp();
    const dist = join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(join(dist, 'index.html'), 'APP');
    const locked = join(dist, 'locked.js');
    writeFileSync(locked, 'x');
    if (process.platform === 'win32') execFileSync('icacls', [locked, '/deny', `${process.env.USERNAME}:(R)`]);
    else execFileSync('chmod', ['000', locked]);
    const serverUrl = pathToFileURL(resolve('src/server.js')).href;
    const code = `
      import { createServer } from ${JSON.stringify(serverUrl)};
      const app = { config: { allowNetworks: ['127.0.0.0/8'], deviceToken: 'abcdefghijklmnop', services: [] }, snapshot: () => ({}), health: { isRestarting: () => false } };
      const s = createServer({ app, staticDir: ${JSON.stringify(dist)}, log: { error() {}, info() {} } });
      s.listen(0, '127.0.0.1', () => console.log('PORT ' + s.address().port));`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c) => (stderr += c));
    const exited = new Promise((r) => child.on('exit', (c) => r(c)));
    const port = await new Promise((r) => child.stdout.on('data', (c) => { const m = String(c).match(/PORT (\d+)/); if (m) r(m[1]); }));
    await fetch(`http://127.0.0.1:${port}/locked.js`).then((r) => r.text()).catch(() => null);
    const alive = await Promise.race([exited.then((c) => `exited ${c}`), new Promise((r) => setTimeout(() => r('alive'), 500))]);
    child.kill();
    if (process.platform === 'win32') execFileSync('icacls', [locked, '/remove:d', process.env.USERNAME]);
    expect(alive, stderr.split('\n').find((l) => /Error/.test(l)) ?? '').toBe('alive');
  });
});

describe('F6 calendar: a failing source never blanks the screen', () => {
  const people = [{ id: 'amy', name: 'Amy', calendars: ['https://cal.example/amy.ics'] }];
  const ICS = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261205T100000Z\r\nDTEND:20261205T110000Z\r\nSUMMARY:Dentist\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const now = new Date('2026-12-05T08:00:00Z');

  function source(replies) {
    let i = 0;
    const fetchImpl = async () => replies[Math.min(i++, replies.length - 1)]();
    return createCalendarSource({ people, fetchImpl });
  }
  const ok = (text) => () => new Response(text, { status: 200 });

  it('F6a HTTP error keeps last good events', async () => {
    const load = source([ok(ICS), () => new Response('nope', { status: 500 })]);
    expect((await load(now)).events).toHaveLength(1);
    const r = await load(now);
    expect(r.events).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
  });

  it('F6b 200 with an HTML login page (not ICS) keeps last good events', async () => {
    const load = source([ok(ICS), ok('<!doctype html><html><body>Sign in</body></html>')]);
    expect((await load(now)).events).toHaveLength(1);
    const r = await load(now);
    expect(r.events.length, `events after HTML reply; errors=${JSON.stringify(r.errors)}`).toBe(1);
  });

  it('F6c 200 with an empty body keeps last good events', async () => {
    const load = source([ok(ICS), ok('')]);
    await load(now);
    const r = await load(now);
    expect(r.events.length, `errors=${JSON.stringify(r.errors)}`).toBe(1);
  });

  it('F6d weird ICS (bad dates, huge RRULE, missing fields) never throws out of load()', async () => {
    const weird = [
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\nDTSTART:notadate\r\nSUMMARY:x\r\nEND:VEVENT\r\nEND:VCALENDAR',
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:y\r\nDTSTART:20261205T100000Z\r\nRRULE:FREQ=SECONDLY\r\nEND:VEVENT\r\nEND:VCALENDAR',
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR',
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:z\r\nDTSTART;VALUE=DATE:20261205\r\nDTEND;VALUE=DATE:20261101\r\nSUMMARY;LANGUAGE=en:A\r\nEND:VEVENT\r\nEND:VCALENDAR',
      'BEGIN:VCALENDAR\r\nBEGIN:VEVENT'
    ];
    for (const w of weird) {
      const load = createCalendarSource({ people, fetchImpl: async () => new Response(w), parse: ical.sync.parseICS });
      const r = await Promise.race([load(now), new Promise((res) => setTimeout(() => res('HANG'), 8000))]);
      expect(r, w.slice(30, 80)).not.toBe('HANG');
      expect(Array.isArray(r.events)).toBe(true);
    }
  }, 60_000);
});
