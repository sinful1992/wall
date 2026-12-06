// Task 229: app self-update source, group restart, log tail with masking, restart activity, server version.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, utimesSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { createApkSource, describeApk } from '../src/apk.js';
import { maskLine, maskLines } from '../src/mask.js';
import { createDocker, demux, splitLogLines, clampLines } from '../src/docker.js';
import { createActivity } from '../src/activity.js';
import { createServerInfo, imageTag } from '../src/serverinfo.js';
import { createServer, createLimiter, clientKind } from '../src/server.js';
import { createApp } from '../src/app.js';
import { mockConfig } from '../src/mock.js';
import { startFromEnv } from '../src/index.js';

const TOKEN = 'abcdefghijklmnop';
const tmp = () => mkdtempSync(join(tmpdir(), 'wd229-'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const servers = [];
afterEach(() => {
  while (servers.length) servers.pop().close();
});
async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

function putApk(dir, bytes, meta = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'app.apk'), bytes);
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ versionCode: 1001, versionName: '0.3.0', sha256: sha(bytes), size: Buffer.byteLength(bytes), ...meta }));
}

describe('app source (which APK the server offers)', () => {
  it('offers the baked app; a higher DATA_DIR override wins; a lower or equal one does not', async () => {
    const baked = join(tmp(), 'apk');
    const data = tmp();
    putApk(baked, 'baked-1010', { versionCode: 1010 });
    const pick = createApkSource([baked, data]);
    expect(await pick()).toMatchObject({ versionCode: 1010, file: join(baked, 'app.apk'), size: 10, sha256: sha('baked-1010') });
    putApk(data, 'data-1009', { versionCode: 1009 });
    expect((await pick()).versionCode).toBe(1010);
    putApk(data, 'data-1010', { versionCode: 1010 });
    expect((await pick()).file).toBe(join(baked, 'app.apk')); // tie: the baked one
    putApk(data, 'data-1011', { versionCode: 1011, versionName: '0.3.1-hotfix' });
    expect(await pick()).toMatchObject({ versionCode: 1011, versionName: '0.3.1-hotfix', file: join(data, 'app.apk') });
    expect(describeApk(await pick())).toEqual({ versionCode: 1011, versionName: '0.3.1-hotfix', sha256: sha('data-1011'), size: 9, url: '/app.apk' });
  });

  it('never offers a file that does not match its JSON (tampered, half copied, bad JSON)', async () => {
    const d = tmp();
    const pick = createApkSource([d, null, undefined]);
    expect(await pick()).toBeNull();
    putApk(d, 'good');
    expect(await pick()).not.toBeNull();
    writeFileSync(join(d, 'app.apk'), 'evil'); // same size, other bytes
    utimesSync(join(d, 'app.apk'), new Date(), new Date(Date.now() + 5000));
    expect(await pick()).toBeNull();
    putApk(d, 'good', { versionCode: 9_000_000_000 });
    expect(await pick()).toBeNull(); // above Android's limit: it could never install and would hide every later release
    putApk(d, 'good', { versionCode: 2_100_000_000 });
    expect((await pick()).versionCode).toBe(2_100_000_000);
    putApk(d, 'good', { size: 3 });
    expect(await pick()).toBeNull(); // size in JSON disagrees
    for (const bad of [
      'not json',
      'null',
      JSON.stringify({ versionCode: '1001', versionName: 'x', sha256: sha('good') }),
      JSON.stringify({ versionCode: 0, versionName: 'x', sha256: sha('good') }),
      JSON.stringify({ versionCode: 1.5, versionName: 'x', sha256: sha('good') }),
      JSON.stringify({ versionCode: 1001, sha256: sha('good') }),
      JSON.stringify({ versionCode: 1001, versionName: 'x'.repeat(41), sha256: sha('good') }),
      JSON.stringify({ versionCode: 1001, versionName: 'x', sha256: sha('good').toUpperCase() }),
      JSON.stringify({ versionCode: 1001, versionName: 'x' })
    ]) {
      writeFileSync(join(d, 'app.json'), bad);
      expect(await pick(), bad).toBeNull();
    }
    // JSON without size is fine when the hash matches
    writeFileSync(join(d, 'app.json'), JSON.stringify({ versionCode: 1001, versionName: 'x', sha256: sha('good') }));
    expect((await pick()).size).toBe(4);
  });

  it('hashes once per file version, again after it changes; a failing hash is no app', async () => {
    const d = tmp();
    putApk(d, 'one');
    const hash = vi.fn(async (f) => sha(readFileSync(f)));
    const pick = createApkSource([d], { hash });
    await pick();
    await pick();
    expect(hash).toHaveBeenCalledTimes(1);
    putApk(d, 'two!');
    expect((await pick()).sha256).toBe(sha('two!'));
    expect(hash).toHaveBeenCalledTimes(2);
    const broken = createApkSource([d], { hash: async () => { throw new Error('EIO'); } });
    expect(await broken()).toBeNull();
  });

  it('/api/app/version and /app.apk always agree, and the download hashes to the advertised sha256', async () => {
    const baked = tmp();
    const data = tmp();
    putApk(baked, 'PK-baked-app');
    const app = { config: { allowNetworks: ['127.0.0.0/8'], deviceToken: TOKEN, services: [] }, snapshot: () => ({}), health: {} };
    const url = await listen(createServer({ app, staticDir: null, apk: createApkSource([baked, data]) }));
    for (const step of ['baked', 'override']) {
      if (step === 'override') putApk(data, 'PK-newer-app-from-data', { versionCode: 2000 });
      const v = await (await fetch(`${url}/api/app/version`)).json();
      const body = Buffer.from(await (await fetch(`${url}/app.apk`)).arrayBuffer());
      expect(sha(body)).toBe(v.sha256);
      expect(body.length).toBe(v.size);
      expect(v.url).toBe('/app.apk');
    }
    expect((await fetch(`${url}/api/app/version`, { method: 'POST' })).status).toBe(405);
    const none = await listen(createServer({ app, staticDir: null }));
    const r = await fetch(`${none}/api/app/version`);
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: 'no app file on the server' });
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
});

describe('log masking', () => {
  it.each([
    ['DB_PASSWORD=hunter2 started', 'DB_PASSWORD=*** started'],
    ['env SONARR__AUTH__APIKEY=abc123def', 'env SONARR__AUTH__APIKEY=***'],
    ['MY_TOKEN = "quoted value here" x', 'MY_TOKEN = "***" x'],
    ['token: eyJhbGciOi.xyz', 'token: ***'],
    ['password=s3cr3t&user=bob', 'password=***&user=bob'],
    ['{"apiKey":"0123456789abcdef"}', '{"apiKey":"***"}'],
    ['api-key 0123456789abcdef', 'api-key ***'], // looks like a flag: hidden
    ['GET /api/v3/series?apikey=deadbeef&page=1', 'GET /api/v3/series?apikey=***&page=1'],
    ['url /library?X-Plex-Token=abc', 'url /library?X-Plex-Token=***'],
    ['Authorization: Bearer abc.def-ghi_jkl=', 'Authorization: ***'],
    ['Authorization: Basic dXNlcjpwYXNzd29yZA==', 'Authorization: ***'],
    ['authorization: token ghp_abc', 'authorization: ***'],
    ['sent Bearer abc.def to upstream', 'sent Bearer *** to upstream'],
    ['Cookie: session=abc123; theme=dark', 'Cookie: ***'],
    ['Set-Cookie: sid=xyz', 'Set-Cookie: ***'],
    ['postgres://user:hunter2@db:5432/x', 'postgres://user:***@db:5432/x'],
    ['proxy https://u:p4ss@host/ ok', 'proxy https://u:***@host/ ok'],
    ['key=abc', 'key=***'],
    ['pass=hunter2', 'pass=***'],
    ['secret_key_base=abc', 'secret_key_base=***'],
    ['X-Api-Key: abcdef123', 'X-Api-Key: ***'],
    ['"token":"abc def"', '"token":"***"'],
    ["api_key='a b' next", "api_key='***' next"],
    ['run --password hunter2 --verbose', 'run --password *** --verbose'],
    ['--token=x', '--token=***'],
    ['GET /x?sig=abc&page=2', 'GET /x?sig=***&page=2'],
    ['monkey=3 passage: ok', 'monkey=*** passage: ***'],
    // leak list from review
    ['DATABASE_URL=postgres://wall:hunter2@db/x', 'DATABASE_URL=postgres://wall:***@db/x'],
    ['mongodb://admin:s3cr3t@mongo', 'mongodb://admin:***@mongo'],
    ['redis://:pw@redis', 'redis://:***@redis'],
    ['\x1b[32mtoken\x1b[0m: abc', 'token: ***'],
    ['{"accessToken":"abc"}', '{"accessToken":"***"}'],
    ['dbPassword: x', 'dbPassword: ***'],
    ['{"pass":"x"}', '{"pass":"***"}'],
    ['apikey abc123', 'apikey ***'],
    ['passphrase=zz', 'passphrase=***'],
    ['private_key=zz', 'private_key=***'],
    ['Set-Cookie: session=1', 'Set-Cookie: ***'],
    ['KEY=x', 'KEY=***'],
    ['authorization: basic dXNlcjpwYXNz', 'authorization: ***'],
    ['password: "correct horse battery"', 'password: "***"'],
    ['"token":"Bearer abc"', '"token":"***"'],
    ['password=ab,cdef', 'password=***'],
    ['env=TOKEN=abc', 'env=TOKEN=***'], // a harmless name does not swallow a secret in its value
    ['url=http://h/x?token=abc&a=1', 'url=http://h/x?token=***&a=1'],
    ['{"user":"bob","accessToken":"abc"}', '{"user":"bob","accessToken":"***"}'],
    ['auth jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part-1 ok', 'auth jwt *** ok'],
    ['post https://hooks.slack.com/services/T000/B000/XXXX done', 'post https://hooks.slack.com/services/*** done'],
    ['to https://discord.com/api/webhooks/123/abc-def', 'to https://discord.com/api/webhooks/***'],
    ['bell\x07 and NUL\x00 gone\ttab kept', 'bell and NUL gone\ttab kept'], // over-masking a harmless word is the price
    ['time=10:00:01 level=info msg="sync ok"', 'time=10:00:01 level=info msg="sync ok"'],
    ['client_secret: zzz', 'client_secret: ***'],
    ['refresh_token=r1 access_token=a1', 'refresh_token=*** access_token=***'],
    ['Secrets: none here', 'Secrets: *** here'], // over-masking a word is fine
    ['[Info] Series refreshed: Bluey', '[Info] Series refreshed: Bluey'],
    ['tokenizer ready', 'tokenizer ready'],
    ['', '']
  ])('%s', (line, want) => {
    expect(maskLine(line)).toBe(want);
  });

  it('cuts lines to 500 characters after masking, and counts only masked lines', () => {
    const long = `${'a'.repeat(495)} PASSWORD=${'x'.repeat(50)}`;
    const m = maskLine(long);
    expect(m).toHaveLength(500);
    expect(m).not.toContain('xxxxx');
    const plainLong = 'b'.repeat(900);
    expect(maskLine(plainLong)).toHaveLength(500);
    expect(maskLines(['plain', 'TOKEN=1', plainLong, 'Bearer abcdefgh'])).toEqual({ lines: ['plain', 'TOKEN=***', `${'b'.repeat(499)}…`, 'Bearer ***'], masked: 2 });
    expect(maskLine(12345)).toBe('12345');
    const t0 = Date.now();
    for (const s of ['A'.repeat(1e6), 'a_'.repeat(5e5), 'Bearer '.repeat(1e5), 'tokentoken'.repeat(1e5), 'key'.repeat(3e5), 'a=b='.repeat(3e5), '?a='.repeat(3e5), '--a '.repeat(3e5), 'x="'.repeat(3e5), 'a:'.repeat(5e5)]) expect(maskLine(s).length).toBeLessThanOrEqual(500);
    expect(Date.now() - t0).toBeLessThan(500); // a huge line cannot stall the server
  });
});

describe('docker logs', () => {
  const frame = (stream, text) => {
    const p = Buffer.from(text);
    const h = Buffer.alloc(8);
    h[0] = stream;
    h.writeUInt32BE(p.length, 4);
    return Buffer.concat([h, p]);
  };

  it('demux: frames, plain TTY text, garbage after frames, cut-off frame', () => {
    expect(demux(Buffer.concat([frame(1, 'out 1\n'), frame(2, 'err 2\n')]))).toBe('out 1\nerr 2\n');
    expect(demux(Buffer.from('2026-01-01T00:00:00Z tty line\n'))).toBe('2026-01-01T00:00:00Z tty line\n');
    expect(demux(Buffer.concat([frame(1, 'a\n'), Buffer.from('tail')]))).toBe('a\ntail');
    expect(demux(Buffer.concat([frame(1, 'a\n'), frame(1, 'abcdef').subarray(0, 10)]))).toBe('a\nab');
    expect(demux(Buffer.alloc(0))).toBe('');
    // a character split across two frames stays whole; a cut-off header after frames is dropped
    const cafe = Buffer.from('café\n');
    const f1 = frame(1, ''); // header only, then patch sizes by hand
    const split = Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 0, 0, 4]), cafe.subarray(0, 4), Buffer.from([1, 0, 0, 0, 0, 0, 0, 2]), cafe.subarray(4)]);
    expect(f1.length).toBe(8);
    expect(demux(split)).toBe('café\n');
    expect(demux(Buffer.concat([frame(1, 'a\n'), Buffer.from([1, 0, 0, 0, 0])]))).toBe('a\n');
    expect(splitLogLines('x\r\n\ny\rz\n')).toEqual(['x', 'yz']);
  });

  it('clampLines: default 50, 1..200, whole numbers', () => {
    expect([undefined, null, '', 'abc', 'NaN'].map(clampLines)).toEqual([50, 50, 50, 50, 50]);
    expect(['0', '-5', '1', '7.9', '200', '201', '1e9', 'Infinity', '1e400', '-Infinity'].map(clampLines)).toEqual([1, 1, 1, 7, 200, 200, 200, 200, 200, 1]);
  });

  it('asks Docker for the tail with timestamps and both streams; errors and bad names reject', async () => {
    const calls = [];
    const body = Buffer.concat([frame(1, 'l1\nl2\n'), frame(2, 'l3\n')]);
    const request = (opts, cb) => {
      calls.push(opts);
      const req = new EventEmitter();
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = opts.path.includes('missing') ? 404 : 200;
        cb(res);
        res.emit('data', body.subarray(0, 5));
        res.emit('data', body.subarray(5));
        res.emit('end');
      };
      req.destroy = (err) => req.emit('error', err);
      return req;
    };
    const d = createDocker({ request });
    expect(await d.logs('sonarr', 2)).toEqual(['l2', 'l3']);
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/containers/sonarr/logs?stdout=1&stderr=1&timestamps=1&tail=2' });
    await d.logs('sonarr', 5000);
    expect(calls[1].path).toContain('tail=200');
    await expect(d.logs('missing', 5)).rejects.toThrow('HTTP 404');
    await expect(d.logs('../x', 5)).rejects.toThrow('bad container name');
  });
});

describe('restart activity', () => {
  it('newest first, at most 20, pending then ok/failed, unknown "by" becomes web', () => {
    let t = Date.UTC(2026, 11, 5, 14, 2, 11);
    const a = createActivity(null, () => t);
    const done = a.start({ id: 'sonarr', name: 'Sonarr', by: 'tablet' });
    expect(a.list()).toEqual([{ at: '2026-12-05T14:02:11.000Z', id: 'sonarr', name: 'Sonarr', action: 'restart', by: 'tablet', result: 'pending' }]);
    done(true);
    expect(a.list()[0].result).toBe('ok');
    a.start({ id: 'x', name: 'X', by: 'evil' })(false);
    expect(a.list()[0]).toMatchObject({ id: 'x', by: 'web', result: 'failed' });
    for (let i = 0; i < 25; i++) {
      t += 1000;
      a.start({ id: `s${i}`, name: `S${i}`, by: 'group' });
    }
    expect(a.list()).toHaveLength(20);
    expect(a.list()[0].id).toBe('s24');
    a.list()[0].id = 'changed outside';
    expect(a.list()[0].id).toBe('s24');
  });

  it('survives a dashboard restart; one still pending then is shown as failed; broken or read-only files are tolerated', () => {
    const d = tmp();
    const f = join(d, 'activity.json');
    const a = createActivity(f);
    a.start({ id: 'radarr', name: 'Radarr', by: 'web' })(true);
    a.start({ id: 'lidarr', name: 'Lidarr', by: 'group' });
    const b = createActivity(f);
    expect(b.list().map((x) => [x.id, x.result])).toEqual([['lidarr', 'failed'], ['radarr', 'ok']]);
    writeFileSync(f, '{broken');
    expect(createActivity(f).list()).toEqual([]);
    const good = { at: '2026-12-05T14:02:11.000Z', id: 'ok', name: 'OK', action: 'restart', by: 'web', result: 'ok' };
    writeFileSync(f, JSON.stringify([{ id: 1 }, null, { id: 'ok', at: 'x' }, { ...good, by: 'evil' }, { ...good, result: '<b>' }, { ...good, at: 'not a date' }, { ...good, name: 'x'.repeat(200) }, { ...good, action: 'rm -rf' }, { ...good, extra: 'dropped' }]));
    expect(createActivity(f).list()).toEqual([good]); // only entries this code could have written, without extra fields
    const ro = createActivity(join(d, 'no', 'such', 'dir', 'a.json'));
    expect(() => ro.start({ id: 'a', name: 'A', by: 'web' })(true)).not.toThrow();
  });
});

describe('server version', () => {
  it('image tag from the build commit; no newer-image check (latest null, never an update)', () => {
    expect(imageTag('6bbed24f00d')).toBe('sha-6bbed24');
    expect([undefined, 'dev', 'XYZ', '123'].map(imageTag)).toEqual(['dev', 'dev', 'dev', 'dev']);
    expect(createServerInfo({ version: '0.3.0', sha: '6bbed24aaaa' })()).toEqual({ version: '0.3.0', image: 'sha-6bbed24', latest: null, updateAvailable: false });
    expect(createServerInfo({ version: '0.3.0', sha: null })()).toMatchObject({ image: 'dev', updateAvailable: false });
  });

});

describe('HTTP: group restart and logs', () => {
  function fakeApp(over = {}) {
    return {
      config: {
        allowNetworks: ['127.0.0.0/8'],
        deviceToken: TOKEN,
        services: [
          { id: 'jf', group: 'Media', restart: true, container: 'jellyfin' },
          { id: 'sonarr', group: 'Downloads', restart: true, container: 'sonarr' },
          { id: 'vw', group: 'Files', restart: false, container: 'vw' }
        ]
      },
      snapshot: () => ({}),
      health: { isRestarting: () => false },
      restart: vi.fn(async () => {}),
      groupCandidates: vi.fn(() => []),
      logs: vi.fn(async () => ['2026 line one', '2026 API_KEY=topsecret']),
      ...over
    };
  }
  const h = { 'x-device-token': TOKEN, 'content-type': 'application/json' };
  const post = (url, body, headers = h) => fetch(url, { method: 'POST', headers, body });

  it('restart-group: token, method, body checks, unknown group, nothing to do, restarts with the limiter', async () => {
    const app = fakeApp({ groupCandidates: vi.fn((g) => (g === 'Media' ? ['jf', 'sonarr'] : [])) });
    let allow = new Set(['jf']);
    const limiter = (id) => allow.has(id);
    const log = { info: vi.fn(), error: vi.fn() };
    const url = await listen(createServer({ app, limiter, log }));
    const u = `${url}/api/restart-group`;
    expect((await fetch(u)).status).toBe(405);
    expect((await post(u, '{"group":"Media"}', {})).status).toBe(401);
    expect((await post(u, 'not json')).status).toBe(400);
    expect((await post(u, JSON.stringify({ group: 'x'.repeat(2000) }))).status).toBe(413);
    for (const b of ['{}', '{"group":""}', '{"group":5}', 'null', '[]']) expect((await post(u, b)).status, b).toBe(400);
    let r = await post(u, '{"group":"Nope"}');
    expect(r.status).toBe(404);
    r = await post(u, '{"group":"Files"}');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, group: 'Files', ids: [], skipped: [] });
    r = await post(u, '{"group":"Media"}');
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ ok: true, group: 'Media', ids: ['jf'], skipped: [{ id: 'sonarr', reason: 'rate limited' }] });
    expect(app.restart).toHaveBeenCalledWith('jf', 'group');
    expect(app.restart).not.toHaveBeenCalledWith('sonarr', expect.anything());
    allow = new Set();
    r = await post(u, '{"group":"Media"}');
    expect(r.status).toBe(200); // everything rate limited: nothing started
    expect((await r.json()).skipped).toHaveLength(2);
  });

  it('restart-group shares the per-service limiter with single restarts', async () => {
    const app = fakeApp({ groupCandidates: () => ['jf'] });
    const url = await listen(createServer({ app, limiter: createLimiter({ perIdMs: 60_000 }) }));
    expect((await post(`${url}/api/restart/jf`, '')).status).toBe(202);
    const r = await post(`${url}/api/restart-group`, '{"group":"Media"}');
    expect(await r.json()).toMatchObject({ ids: [], skipped: [{ id: 'jf', reason: 'rate limited' }] });
  });

  it('logs: token, only restartable services, line count, masking, Docker failure is 502', async () => {
    const app = fakeApp();
    const log = { info: vi.fn(), error: vi.fn() };
    const url = await listen(createServer({ app, log }));
    expect((await fetch(`${url}/api/logs/jf`)).status).toBe(401);
    const get = (p) => fetch(`${url}${p}`, { headers: { 'x-device-token': TOKEN } });
    expect((await fetch(`${url}/api/logs/jf`, { method: 'POST', headers: h })).status).toBe(405);
    expect((await get('/api/logs/vw')).status).toBe(404);
    expect((await get('/api/logs/nope')).status).toBe(404);
    expect((await get('/api/logs/%E0%A4%A')).status).toBe(404);
    const r = await get('/api/logs/jf?lines=9999');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: 'jf', lines: ['2026 line one', '2026 API_KEY=***'], masked: 1 });
    expect(app.logs).toHaveBeenLastCalledWith('jf', 200);
    await get('/api/logs/jf');
    expect(app.logs).toHaveBeenLastCalledWith('jf', 50);
    app.logs.mockRejectedValueOnce(new Error('socket gone'));
    const bad = await get('/api/logs/sonarr?lines=3');
    expect(bad.status).toBe(502);
    expect((await bad.json()).error).not.toContain('socket');
    expect(log.error).toHaveBeenCalledWith('logs sonarr failed: socket gone');
  });

  it('single restart records who asked: the Android app (Dalvik) is the tablet, anything else web', async () => {
    expect(clientKind('Dalvik/2.1.0 (Linux; U; Android 13; SM-X200)')).toBe('tablet');
    expect(clientKind('Mozilla/5.0 (Linux; Android 13) Chrome/120')).toBe('web');
    expect(clientKind(undefined)).toBe('web');
    const app = fakeApp();
    const url = await listen(createServer({ app }));
    await post(`${url}/api/restart/jf`, '', { ...h, 'user-agent': 'Dalvik/2.1.0 (Linux; U; Android 13)' });
    expect(app.restart).toHaveBeenLastCalledWith('jf', 'tablet');
  });
});

describe('app: group candidates, activity, logs, server version in the snapshot', () => {
  it('picks only down/slow restartable services of the group that are not already restarting', async () => {
    const app = createApp({ config: mockConfig, mock: true, mockDelayScale: 0, mockRestartMs: 30 });
    await app.tick();
    expect(app.groupCandidates('Media')).toEqual(['immich']); // slow in the mock; Jellyfin is up
    expect(app.groupCandidates('Security')).toEqual([]); // Vaultwarden is not restartable
    expect(app.groupCandidates('Nope')).toEqual([]);
    const p = app.restart('immich', 'group');
    expect(app.groupCandidates('Media')).toEqual([]); // already restarting
    let s = app.snapshot();
    expect(s.lab.activity[0]).toMatchObject({ id: 'immich', name: 'Immich', by: 'group', result: 'pending', action: 'restart' });
    await p;
    s = app.snapshot();
    expect(s.lab.activity[0].result).toBe('ok');
    expect(s.server).toEqual({ version: '0.0.0', image: 'dev', latest: null, updateAvailable: false });
    expect(await app.logs('jelly', 2)).toEqual(['2026-01-01T10:00:02.000000000Z [jelly] config loaded, API_KEY=mock-secret-value', '2026-01-01T10:00:03.000000000Z [jelly] listening']);
  });

  it('a failed docker restart is recorded as failed', async () => {
    const d = tmp();
    const docker = { inspect: async () => ({ exists: true, running: false }), restart: vi.fn(async () => { throw new Error('nope'); }), logs: async () => [] };
    const config = { ...mockConfig, services: [{ id: 'a', name: 'A', group: 'G', container: 'a', restart: true }] };
    const app = createApp({ config, docker, dataDir: d, fetchImpl: async () => ({ ok: true, status: 200 }), hostsOptions: { procRoot: '/nonexistent', sysRoot: '/nonexistent', hostfs: '/nonexistent' }, version: '0.3.0', sha: 'abcdef1234' });
    await expect(app.restart('a', 'tablet')).rejects.toThrow('nope');
    const s = app.snapshot();
    expect(s.lab.activity[0]).toMatchObject({ id: 'a', by: 'tablet', result: 'failed' });
    expect(s.server).toMatchObject({ version: '0.3.0', image: 'sha-abcdef1' });
    expect(JSON.parse(readFileSync(join(d, 'activity.json'), 'utf8'))[0].result).toBe('failed');
  });

  it('startFromEnv: version from package.json, app source from APK_DIR and DATA_DIR', async () => {
    const d = tmp();
    const baked = tmp();
    putApk(baked, 'PK-from-env', { versionCode: 1234 });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { server, stop } = startFromEnv({ MOCK: '1', PORT: '0', HOST: '127.0.0.1', DATA_DIR: d, APK_DIR: baked, MOCK_DELAY_SCALE: '0' });
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    expect((await (await fetch(`${base}/api/app/version`)).json()).versionCode).toBe(1234);
    const s = await (await fetch(`${base}/api/state`)).json();
    expect(s.server.version).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    expect(Array.isArray(s.lab.activity)).toBe(true);
    stop();
    log.mockRestore();
  });
});

describe('release helpers (CI)', async () => {
  const { metaFor, checkNewer, main } = await import('../../scripts/release-meta.mjs');

  it('metaFor: code, name, sha256 and size of the exact bytes; refuses bad versions', () => {
    expect(metaFor(Buffer.from('apk'), '1042', '0.3.42')).toEqual({ versionCode: 1042, versionName: '0.3.42', sha256: sha('apk'), size: 3 });
    for (const [c, n] of [['x', 'a'], ['0', 'a'], ['1.5', 'a'], ['1', ''], ['1', 'x'.repeat(41)], ['1', undefined]]) expect(() => metaFor(Buffer.from('a'), c, n)).toThrow();
  });

  it('checkNewer: only a higher versionCode may be published (rollback = a newer commit)', () => {
    expect(checkNewer(null, { versionCode: 1001 }, 8)).toBeNull();
    expect(checkNewer({ versionCode: 1041 }, { versionCode: 1042 })).toBeNull();
    expect(checkNewer({ versionCode: 1042 }, { versionCode: 1042 })).toMatch('not above the last published 1042');
    expect(checkNewer({ versionCode: 1042 }, { versionCode: 9 })).toMatch('tablet would refuse');
    expect(checkNewer(null, { versionCode: 8 }, 8)).toMatch('not above');
    // fail closed: an unreadable previous code, a bad floor, a code Android cannot take
    expect(checkNewer({ versionCode: 'x' }, { versionCode: 9 }, 8)).toMatch('last published app.json has no valid versionCode');
    expect(checkNewer({ versionCode: '2000' }, { versionCode: 1050 })).toMatch('no valid versionCode');
    expect(checkNewer({}, { versionCode: 1050 })).toMatch('no valid versionCode');
    expect(checkNewer(null, { versionCode: 1050 }, NaN)).toMatch('bad floor');
    expect(checkNewer(null, { versionCode: 2_100_000_001 })).toMatch('no valid versionCode');
    expect(checkNewer(null, {})).toMatch('no valid versionCode');
  });

  it('CLI: write then check, exit codes', () => {
    const d = tmp();
    const apk = join(d, 'app.apk');
    writeFileSync(apk, 'PK-app');
    const out = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(main(['write', apk, '1050', '0.3.50', join(d, 'new.json')])).toBe(0);
    const meta = JSON.parse(readFileSync(join(d, 'new.json'), 'utf8'));
    expect(meta.sha256).toBe(sha('PK-app'));
    writeFileSync(join(d, 'prev.json'), JSON.stringify({ versionCode: 1049 }));
    expect(main(['check', join(d, 'prev.json'), join(d, 'new.json')])).toBe(0);
    writeFileSync(join(d, 'prev.json'), JSON.stringify({ versionCode: 1050 }));
    expect(main(['check', join(d, 'prev.json'), join(d, 'new.json')])).toBe(1);
    expect(main(['check', 'none', join(d, 'new.json'), '8'])).toBe(0);
    expect(main(['check', join(d, 'missing.json'), join(d, 'new.json')])).toBe(1); // a previous file that cannot be read fails closed
    expect(main(['check', 'none', join(d, 'new.json'), 'abc'])).toBe(1);
    expect(main(['check', 'none', join(d, 'new.json'), '2000'])).toBe(1);
    expect(() => metaFor(Buffer.from('a'), '2100000001', 'x')).toThrow();
    expect(main(['nope'])).toBe(2);
    out.mockRestore();
    err.mockRestore();
  });

  it('the image bakes apk/ and points APK_DIR at it; CI publishes only main and checks the code goes up', () => {
    const root = new URL('../../', import.meta.url);
    const docker = readFileSync(new URL('Dockerfile', root), 'utf8');
    expect(docker).toMatch(/COPY apk\/ \.\/apk\//);
    expect(docker).toMatch(/APK_DIR=\/app\/apk/);
    const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
    expect(ci).toMatch(/needs: \[test, app\]/);
    expect(ci).toMatch(/release-meta\.mjs check/);
    const android = readFileSync(new URL('.github/workflows/android.yml', root), 'utf8');
    expect(android).toMatch(/fetch-depth: 0/);
    expect(android).toMatch(/WD_VERSION_CODE=\$code/);
  });
});
