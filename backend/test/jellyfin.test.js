// Task 231: the Jellyfin page — sessions, today's plays, recently added, posters, and the key never leaking.
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cleanStream,
  cleanSessions,
  cleanCounts,
  cleanLatest,
  cleanPlays,
  cleanTasks,
  createJellyfin,
  normaliseJellyfin,
  reasonText,
  resolution,
  videoLabel,
  audioLabel,
  channelsLabel,
  describeItem,
  MAX_STREAMS,
  IMAGE_MAX_BYTES
} from '../src/jellyfin.js';
import { createMockJellyfinFetch, mockJellyfinData, mockConfig, mockPng } from '../src/mock.js';
import { createApp } from '../src/app.js';
import { createServer } from '../src/server.js';
import { normalise } from '../src/config.js';

const KEY = 'abcdef0123456789abcdef0123456789';
const T = 10_000_000;
const NOW = Date.parse('2026-12-05T16:00:00Z');
const tmp = () => mkdtempSync(join(tmpdir(), 'wd231-'));
const servers = [];
afterEach(() => {
  while (servers.length) servers.pop().close();
});
async function listen(server) {
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fetch() over the mock data with per-path overrides; records every call. */
function fakeFetch(over = {}) {
  const base = createMockJellyfinFetch(() => NOW);
  const f = async (url, opts) => {
    f.calls.push({ url, opts });
    const path = new URL(url).pathname;
    if (path in over) {
      const o = over[path];
      return typeof o === 'function' ? o(url, opts) : json(o);
    }
    return base(url, opts);
  };
  f.calls = [];
  return f;
}

const source = (fetchImpl, extra = {}) => createJellyfin({ jellyfin: { url: 'http://jf:8096', apiKey: KEY }, fetchImpl, now: () => NOW, ...extra });

describe('labels', () => {
  it('names resolutions, ranges, codecs and channels', () => {
    expect(resolution(3840, 2160)).toBe('4K');
    expect(resolution(3840, 1600)).toBe('4K'); // scope film: wide but short
    expect(resolution(1920, 800)).toBe('1080p');
    expect(resolution(1280, 720)).toBe('720p');
    expect(resolution(720, 576)).toBe('SD');
    expect(resolution(null, undefined)).toBeNull();
    expect(videoLabel({ Width: 3840, Height: 2160, Codec: 'hevc', VideoRangeType: 'DOVIWithHDR10' })).toBe('4K · Dolby Vision · HEVC');
    expect(videoLabel({ Width: 1920, Height: 1080, Codec: 'h264', VideoRangeType: 'SDR' })).toBe('1080p · H.264');
    expect(videoLabel({ Codec: 'weird' })).toBe('WEIRD');
    expect(videoLabel({})).toBeNull();
    expect(videoLabel(null)).toBeNull();
    expect(audioLabel({ Codec: 'truehd', Channels: 8 })).toBe('TrueHD 7.1');
    expect(audioLabel({ Codec: 'eac3', Channels: 6 })).toBe('DD+ 5.1');
    expect(audioLabel({ Codec: 'xyz', Channels: 3 })).toBe('XYZ 3 ch');
    expect(audioLabel({})).toBeNull();
    expect(channelsLabel(1)).toBe('Mono');
    expect(channelsLabel('8')).toBeNull();
  });

  it('turns transcode reasons into words, and drops junk', () => {
    expect(reasonText('VideoRangeTypeNotSupported')).toBe('HDR not supported');
    expect(reasonText('VideoFramerateNotSupported')).toBe('video framerate not supported');
    expect(reasonText('<script>')).toBeNull();
    expect(reasonText(42)).toBeNull();
    expect(reasonText('A'.repeat(61))).toBeNull();
  });

  it('describes episodes, tracks, albums, series and films', () => {
    expect(describeItem({ Type: 'Episode', Name: 'Pilot', SeriesName: 'Show', SeriesId: 'a'.repeat(32), Id: 'b'.repeat(32), ParentIndexNumber: 1, IndexNumber: 2 })).toMatchObject({ title: 'Show', subtitle: 'S1·E2 · Pilot', poster: 'a'.repeat(32) });
    expect(describeItem({ Type: 'Episode', Name: 'Special', Id: 'b'.repeat(32), IndexNumber: 3 })).toMatchObject({ title: 'Special', subtitle: 'E3 · Special', poster: 'b'.repeat(32) });
    expect(describeItem({ Type: 'Episode', Name: 'Odd', SeriesName: 'Show' }).subtitle).toBe('Odd');
    // a track whose album has no picture falls back to its own, then to none
    expect(describeItem({ Type: 'Audio', Name: 'Song', Artists: ['Band'], AlbumId: 'c'.repeat(32), Id: 'd'.repeat(32) })).toMatchObject({ kind: 'audio', subtitle: 'Band', poster: null });
    expect(describeItem({ Type: 'Audio', Name: 'Song', AlbumId: 'c'.repeat(32), Id: 'd'.repeat(32), ImageTags: { Primary: 'x' } }).poster).toBe('d'.repeat(32));
    expect(describeItem({ Type: 'MusicAlbum', Name: 'LP', Artists: ['Band'], Id: 'e'.repeat(32) })).toMatchObject({ subtitle: 'Band', poster: null });
    expect(describeItem({ Type: 'Series', Name: 'S', Id: 'f'.repeat(32) }).subtitle).toBeNull();
    expect(describeItem({ Type: 'Movie', Name: 'Film', Id: 'not-hex' })).toMatchObject({ title: 'Film', subtitle: null, poster: null });
    expect(describeItem({ Type: 'AudioBook', MediaType: 'Audio' })).toMatchObject({ title: 'Unknown', kind: 'audio' });
    expect(describeItem(null)).toMatchObject({ type: 'Item', title: 'Unknown' });
  });
});

describe('cleanStream / cleanSessions', () => {
  const data = mockJellyfinData(NOW);

  it('drops IP addresses and device ids, keeps who/what/where', () => {
    const out = cleanSessions(data['/Sessions'], NOW);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/10\.0\.0\.40|secret-device|RemoteEndPoint|DeviceId|mock-s1/);
    expect(out.streams.map((s) => s.device)).toEqual(['Bedroom TV', 'Kitchen speaker', 'Living Room TV', 'Kitchen tablet']); // paused last
    expect(out.playing).toBe(3);
    expect(out.transcoding).toBe(1);
    expect(out.idle).toEqual([{ device: "Mum's phone", user: 'Mum', client: 'Jellyfin Mobile' }]);
  });

  it('explains a transcode', () => {
    const s = cleanStream(data['/Sessions'][1]);
    expect(s).toMatchObject({ method: 'transcode', reasons: ['HDR not supported', 'subtitles burned in'], transcode: { to: 'H.264 + AAC', hw: 'qsv', fps: 94, mbps: 12.4 }, subtitles: 'English - PGSSUB', audio: 'DD+ 5.1' });
  });

  it('calls video copied + audio converted "audio", and DirectStream "remux"', () => {
    const base = data['/Sessions'][1];
    const a = cleanStream({ ...base, TranscodingInfo: { ...base.TranscodingInfo, IsVideoDirect: true, IsAudioDirect: false, HardwareAccelerationType: 'none' } });
    expect(a.method).toBe('audio');
    expect(a.transcode.hw).toBeNull();
    const r = cleanStream({ ...base, PlayState: { ...base.PlayState, PlayMethod: 'DirectStream' }, TranscodingInfo: undefined });
    expect(r).toMatchObject({ method: 'remux', transcode: null, reasons: [] });
    expect(cleanStream({ ...base, PlayState: {} }).method).toBeNull();
  });

  it('survives a session with almost nothing in it', () => {
    const s = cleanStream({ NowPlayingItem: { Type: 'TvChannel' } });
    expect(s).toMatchObject({ user: 'Someone', device: 'Unknown device', title: 'Unknown', runtimeS: null, positionS: null, paused: false, video: null, audio: null });
    expect(cleanStream({})).toBeNull();
    expect(cleanStream({ NowPlayingItem: 'x' })).toBeNull();
    expect(cleanSessions('nope').streams).toEqual([]);
    expect(cleanSessions([null, 1, {}]).streams).toEqual([]);
  });

  it('clamps the position to the runtime and ignores a negative one', () => {
    const it0 = { Type: 'Movie', Name: 'M', RunTimeTicks: 100 * T };
    expect(cleanStream({ NowPlayingItem: it0, PlayState: { PositionTicks: 500 * T } }).positionS).toBe(100);
    expect(cleanStream({ NowPlayingItem: it0, PlayState: { PositionTicks: -5 } }).positionS).toBeNull();
    expect(cleanStream({ NowPlayingItem: { ...it0, RunTimeTicks: 0 }, PlayState: { PositionTicks: 50 * T } })).toMatchObject({ runtimeS: null, positionS: 50 });
  });

  it('caps a flood of sessions and says how many more', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ Id: `s${i}`, DeviceName: `TV ${String(i).padStart(2, '0')}`, NowPlayingItem: { Type: 'Movie', Name: `M${i}` }, PlayState: {} }));
    const out = cleanSessions(many, NOW);
    expect(out.streams).toHaveLength(MAX_STREAMS);
    expect(out.more).toBe(60 - MAX_STREAMS);
    expect(out.playing).toBe(60);
  });

  it('lists idle devices only once, recent, and not when the same device is playing', () => {
    const recent = new Date(NOW - 10_000).toISOString();
    const out = cleanSessions(
      [
        { DeviceName: 'TV', NowPlayingItem: { Type: 'Movie', Name: 'M' }, PlayState: {} },
        { DeviceName: 'TV', LastActivityDate: recent },
        { DeviceName: 'Phone', LastActivityDate: recent },
        { DeviceName: 'Phone', LastActivityDate: recent },
        { DeviceName: 'Old', LastActivityDate: new Date(NOW - 3_600_000).toISOString() },
        { DeviceName: 'NoDate' },
        { LastActivityDate: recent }
      ],
      NOW
    );
    expect(out.idle.map((x) => x.device)).toEqual(['Phone']);
  });
});

describe('library, recent, tasks', () => {
  it('counts with defaults, and null for junk', () => {
    expect(cleanCounts({ MovieCount: 3 })).toEqual({ movies: 3, series: 0, episodes: 0, albums: 0, songs: 0 });
    expect(cleanCounts(null)).toBeNull();
  });

  it('recently added: capped, series have no added date, bad dates dropped', () => {
    const list = [
      { Id: 'a'.repeat(32), Type: 'Series', Name: 'S', ChildCount: 2, DateCreated: '2020-01-01T00:00:00Z' },
      { Id: 'b'.repeat(32), Type: 'Movie', Name: 'M', DateCreated: 'nope' },
      { Type: 'Movie', Name: 'NoId', DateCreated: '2026-12-01T00:00:00Z' },
      { Type: 'Movie' },
      null,
      ...Array.from({ length: 20 }, (_, i) => ({ Type: 'Movie', Name: `X${i}` }))
    ];
    const out = cleanLatest(list);
    expect(out).toHaveLength(8);
    expect(out[0]).toMatchObject({ subtitle: '2 new', addedAt: null });
    expect(out[1].addedAt).toBeNull();
    expect(out[2]).toMatchObject({ addedAt: '2026-12-01T00:00:00.000Z' });
    expect(out[2].id).toMatch(/^[0-9a-f]{12}$/);
    expect(cleanLatest({})).toBeNull();
  });

  it('running tasks only', () => {
    expect(cleanTasks([{ Name: 'Scan', State: 'Running', CurrentProgressPercentage: 42.6 }, { Name: 'Idle', State: 'Idle' }, { State: 'Running' }])).toEqual([{ name: 'Scan', percent: 43 }]);
    expect(cleanTasks([{ Name: 'Scan', State: 'Running' }])).toEqual([{ name: 'Scan', percent: null }]);
    expect(cleanTasks(null)).toBeNull();
  });
});

describe("cleanPlays (today's plays from the activity log)", () => {
  const users = new Map([['u1', 'admin']]);
  const e = (date, Type, Name, UserId = 'u1') => ({ Date: date, Type, Name, UserId });

  it('counts today in London time, films and songs apart, per device', () => {
    const out = cleanPlays(
      [
        e('2026-12-05T15:00:00Z', 'VideoPlayback', 'admin is playing Harbour Lights - The Lighthouse on Bedroom TV'),
        e('2026-12-05T14:00:00Z', 'AudioPlayback', 'admin is playing Frank Sinatra - Fly Me on Living Room TV'),
        e('2026-12-05T13:00:00Z', 'VideoPlaybackStopped', 'admin has finished playing X on Bedroom TV'),
        e('2026-12-05T00:30:00Z', 'VideoPlayback', 'admin is playing Early on Bedroom TV'), // 00:30 London = today
        e('2026-12-04T23:30:00Z', 'VideoPlayback', 'admin is playing Yesterday on Bedroom TV'), // 23:30 London yesterday
        e('2026-12-01T10:00:00Z', 'VideoPlayback', 'admin is playing Monday on Bedroom TV'),
        e('2026-11-20T10:00:00Z', 'VideoPlayback', 'admin is playing Old on Bedroom TV')
      ],
      { users, now: NOW }
    );
    expect(out).toMatchObject({ videos: 2, songs: 1, week: { videos: 4, songs: 1 } });
    expect(out.devices).toEqual([
      { device: 'Bedroom TV', plays: 2 },
      { device: 'Living Room TV', plays: 1 }
    ]);
    expect(out.recent[0]).toEqual({ at: '2026-12-05T15:00:00.000Z', user: 'admin', title: 'Harbour Lights - The Lighthouse', device: 'Bedroom TV', kind: 'video' });
  });

  it('uses the last " on " so titles with "on" survive; skips lines it cannot read', () => {
    const out = cleanPlays(
      [
        e('2026-12-05T15:00:00Z', 'VideoPlayback', 'admin is playing Once on a Time on Living Room TV'),
        e('2026-12-05T15:01:00Z', 'VideoPlayback', 'someone else is playing X on TV'),
        e('2026-12-05T15:02:00Z', 'VideoPlayback', 'admin is playing NoDevice'),
        e('2026-12-05T15:03:00Z', 'VideoPlayback', 'admin is playing  on TV'),
        e('2026-12-05T15:04:00Z', 'VideoPlayback', 'admin is playing Z on TV', 'unknown-user'),
        e('garbage', 'VideoPlayback', 'admin is playing Bad date on TV'),
        e('2026-12-06T15:00:00Z', 'VideoPlayback', 'admin is playing Future on TV'),
        { Type: 'VideoPlayback' },
        null
      ],
      { users, now: NOW }
    );
    expect(out.recent.map((p) => p.title)).toEqual(['Once on a Time']);
    // every play counts, today as in the week, even when its sentence cannot be read
    expect(out.videos).toBe(5);
    expect(out.week.videos).toBe(5);
    expect(out.recent[0].device).toBe('Living Room TV');
    expect(cleanPlays(undefined)).toBeNull();
  });

  it('caps the list at 8', () => {
    const many = Array.from({ length: 30 }, (_, i) => e(new Date(NOW - i * 60_000).toISOString(), 'AudioPlayback', `admin is playing T${i} on TV`));
    const out = cleanPlays(many, { users, now: NOW });
    expect(out.songs).toBe(30);
    expect(out.recent).toHaveLength(8);
    expect(out.recent[0].title).toBe('T0');
  });
});

describe('normaliseJellyfin', () => {
  const fail = (m) => {
    throw new Error(m);
  };
  const env = (v) => (v === 'env:JELLYFIN_API_KEY' ? KEY : v);
  it('defaults and validates', () => {
    expect(normaliseJellyfin(undefined, fail, env)).toBeNull();
    expect(normaliseJellyfin(false, fail, env)).toBeNull();
    expect(normaliseJellyfin({}, fail, env)).toEqual({ url: 'http://localhost:8096', apiKey: KEY });
    expect(normaliseJellyfin({ url: 'http://jf:8096/' }, fail, env).url).toBe('http://jf:8096');
    expect(() => normaliseJellyfin('yes', fail, env)).toThrow(/block/);
    expect(() => normaliseJellyfin({ url: 'ftp://x' }, fail, env)).toThrow(/url/);
    expect(() => normaliseJellyfin({ url: 'http://x?api_key=1' }, fail, env)).toThrow(/url/);
    // a password in the url would reach error messages and logs
    expect(() => normaliseJellyfin({ url: 'http://user:pass@jf:8096' }, fail, env)).toThrow(/url/);
    expect(() => normaliseJellyfin({ url: 'http://jf:8096/x@y' }, fail, env)).toThrow(/url/);
    expect(() => normaliseJellyfin({ apiKey: 'short' }, fail, env)).toThrow(/apiKey/);
    expect(() => normaliseJellyfin({ apiKey: 'has space" injected' + 'x'.repeat(20) }, fail, env)).toThrow(/apiKey/);
  });
  it('config without a jellyfin block still loads; with one, the env var must be set', () => {
    const raw = { deviceToken: 'x'.repeat(16) };
    expect(normalise(raw, {}).jellyfin).toBeNull();
    expect(() => normalise({ ...raw, jellyfin: {} }, {})).toThrow(/JELLYFIN_API_KEY is not set/);
    expect(normalise({ ...raw, jellyfin: {} }, { JELLYFIN_API_KEY: KEY }).jellyfin.apiKey).toBe(KEY);
  });
});

describe('createJellyfin', () => {
  it('sends the key only in the Authorization header, never in a URL or the snapshot', async () => {
    const f = fakeFetch();
    const j = source(f);
    await j.refresh();
    expect(f.calls.length).toBeGreaterThan(5);
    for (const c of f.calls) {
      expect(c.url).not.toContain(KEY);
      expect(c.opts.headers.authorization).toBe(`MediaBrowser Token="${KEY}"`);
      expect(c.opts.signal).toBeInstanceOf(AbortSignal);
    }
    const snap = j.snapshot();
    expect(JSON.stringify(snap)).not.toContain(KEY);
    expect(snap).toMatchObject({ up: true, playing: 3, server: { version: '10.11.0' }, counts: { movies: 178 }, tasks: [{ name: 'Scan Media Library', percent: 42 }] });
    expect(snap.today.videos).toBe(3);
    expect(snap.recent).toHaveLength(3);
  });

  it('asks for recently added as the admin user (an API key has no user)', async () => {
    const f = fakeFetch();
    await source(f).refresh();
    const latest = f.calls.find((c) => c.url.includes('/Items/Latest'));
    expect(latest.url).toContain('userId=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1');
  });

  it('Jellyfin down: up=false, nothing shown as playing, slow data kept, error thrown for the error list', async () => {
    let down = false;
    const base = fakeFetch();
    const f = async (url, opts) => {
      if (down) throw new TypeError('fetch failed');
      return base(url, opts);
    };
    let t = NOW;
    const j = source(f, { now: () => t });
    await j.refresh();
    down = true;
    t += 30_000;
    await expect(j.refresh()).rejects.toThrow('Jellyfin is not answering');
    const snap = j.snapshot();
    expect(snap).toMatchObject({ up: false, streams: [], playing: 0, tasks: null, counts: { movies: 178 } });
    expect(j.posterIds().has('b0000000000000000000000000000001')).toBe(false); // the playing film's poster is no longer served
  });

  it('first contact fails: no crash, everything empty, retries the slow part next tick', async () => {
    let bad = true;
    const base = fakeFetch();
    const f = async (url, opts) => {
      if (bad) return new Response('no', { status: 401 });
      return base(url, opts);
    };
    let t = NOW;
    const j = source(f, { now: () => t });
    await expect(j.refresh()).rejects.toThrow();
    expect(j.snapshot()).toMatchObject({ up: false, server: null, counts: null, recent: null, today: null });
    t += 30_000;
    bad = false;
    await j.refresh();
    expect(j.snapshot()).toMatchObject({ up: true, counts: { movies: 178 } });
  });

  it('slow data is fetched every 5 minutes, sessions every tick', async () => {
    const f = fakeFetch();
    let t = NOW;
    const j = source(f, { now: () => t });
    await j.refresh();
    const n0 = f.calls.filter((c) => c.url.includes('/Items/Counts')).length;
    t += 60_000;
    await j.refresh();
    expect(f.calls.filter((c) => c.url.includes('/Items/Counts')).length).toBe(n0);
    expect(f.calls.filter((c) => c.url.includes('/Sessions')).length).toBe(2);
    t += 5 * 60_000;
    await j.refresh();
    expect(f.calls.filter((c) => c.url.includes('/Items/Counts')).length).toBe(n0 + 1);
  });

  it('bad JSON from one endpoint keeps the rest', async () => {
    const f = fakeFetch({ '/Items/Counts': () => new Response('{not json', { status: 200 }), '/System/ActivityLog/Entries': { Items: 'nope' } });
    const j = source(f);
    await j.refresh();
    expect(j.snapshot()).toMatchObject({ up: true, counts: null, today: null, playing: 3 });
  });

  it('a hanging Jellyfin times out instead of freezing the tick', async () => {
    const hang = (url, opts) =>
      new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
      });
    const j = source(hang, { timeoutMs: 50 });
    const t0 = Date.now();
    await expect(j.refresh()).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(j.snapshot().up).toBe(false);
  });

  it('zero sessions', async () => {
    const j = source(fakeFetch({ '/Sessions': [] }));
    await j.refresh();
    expect(j.snapshot()).toMatchObject({ up: true, streams: [], playing: 0, transcoding: 0, idle: [], more: 0 });
  });
});

describe('poster proxy', () => {
  async function ready(over) {
    const f = fakeFetch(over);
    const j = source(f);
    await j.refresh();
    return { j, f };
  }

  it('serves only ids in the snapshot, 32 hex', async () => {
    const { j, f } = await ready();
    expect(await j.image('b0000000000000000000000000000001')).toMatchObject({ type: 'image/png' });
    expect(await j.image('b0000000000000000000000000000099')).toBeNull(); // hex but not on the page
    expect(await j.image('../System/Info')).toBeNull();
    expect(await j.image('B0000000000000000000000000000001')).toBeNull();
    const img = f.calls.filter((c) => c.url.includes('/Images/'));
    expect(img).toHaveLength(1);
    expect(img[0].url).toBe('http://jf:8096/Items/b0000000000000000000000000000001/Images/Primary?maxWidth=240&quality=80');
    expect(img[0].url).not.toContain(KEY);
  });

  it('caches, and refuses non-images, empty and oversized replies', async () => {
    let streamSent = () => 0;
    const big = Buffer.alloc(IMAGE_MAX_BYTES + 1);
    let mode = 'ok';
    const { j, f } = await ready({
      '/Items/b0000000000000000000000000000001/Images/Primary': () => {
        if (mode === 'html') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
        if (mode === 'big') return new Response(big, { headers: { 'content-type': 'image/jpeg' } });
        if (mode === 'biglen') return new Response('x', { headers: { 'content-type': 'image/jpeg', 'content-length': String(IMAGE_MAX_BYTES + 5) } });
        if (mode === 'empty') return new Response(new Uint8Array(0), { headers: { 'content-type': 'image/jpeg' } });
        if (mode === 'stream') {
          // no content-length and an endless body: reading stops just past the cap
          let sent = 0;
          const body = new ReadableStream({
            pull(c) {
              sent += 65536;
              c.enqueue(new Uint8Array(65536));
              if (sent > 50 * 1024 * 1024) c.close();
            }
          });
          streamSent = () => sent;
          return new Response(body, { headers: { 'content-type': 'image/jpeg' } });
        }
        if (mode === '404') return new Response('', { status: 404, headers: { 'content-type': 'image/jpeg' } });
        return new Response(mockPng('01'), { headers: { 'content-type': 'image/jpeg; charset=binary' } });
      }
    });
    for (mode of ['html', 'big', 'biglen', 'empty', '404', 'stream']) expect(await j.image('b0000000000000000000000000000001'), mode).toBeNull();
    expect(streamSent()).toBeLessThan(IMAGE_MAX_BYTES + 4 * 65536);
    mode = 'ok';
    expect((await j.image('b0000000000000000000000000000001')).type).toBe('image/jpeg');
    const before = f.calls.length;
    await j.image('b0000000000000000000000000000001');
    expect(f.calls.length).toBe(before);
  });
});

describe('MOCK app + HTTP', () => {
  async function mockServer() {
    const app = createApp({ config: mockConfig, mock: true, dataDir: tmp() });
    await app.tick();
    return { app, base: await listen(createServer({ app, staticDir: null, log: {} })) };
  }

  it('/api/state carries the jellyfin block without the key', async () => {
    const { base } = await mockServer();
    const body = await (await fetch(`${base}/api/state`)).text();
    expect(body).not.toContain(mockConfig.jellyfin.apiKey);
    const s = JSON.parse(body);
    expect(s.jellyfin).toMatchObject({ up: true, playing: 3, transcoding: 1 });
    expect(s.errors).not.toContain('jellyfin');
  });

  it('/api/jellyfin/image: PNG for a listed poster, 404 otherwise, 405 for POST', async () => {
    const { base } = await mockServer();
    const ok = await fetch(`${base}/api/jellyfin/image/b0000000000000000000000000000002`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await ok.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG');
    expect((await fetch(`${base}/api/jellyfin/image/ffffffffffffffffffffffffffffffff`)).status).toBe(404);
    expect((await fetch(`${base}/api/jellyfin/image/%E0%A4%A`)).status).toBe(404);
    expect((await fetch(`${base}/api/jellyfin/image/b0000000000000000000000000000002`, { method: 'POST' })).status).toBe(405);
  });

  it('a throwing image fetch is a 502, not a crash', async () => {
    const app = { config: { ...mockConfig, services: [] }, snapshot: () => ({}), jellyfinImage: async () => {
      throw new Error('boom');
    } };
    const base = await listen(createServer({ app, staticDir: null, log: {} }));
    expect((await fetch(`${base}/api/jellyfin/image/b0000000000000000000000000000002`)).status).toBe(502);
  });

  it('jellyfin off: block is null and the image route 404s', async () => {
    const app = createApp({ config: { ...mockConfig, jellyfin: null }, mock: true, dataDir: tmp() });
    await app.tick();
    expect(app.snapshot().jellyfin).toBeNull();
    const base = await listen(createServer({ app, staticDir: null, log: {} }));
    expect((await fetch(`${base}/api/jellyfin/image/b0000000000000000000000000000002`)).status).toBe(404);
  });

  it('Jellyfin failing lands in errors[] as "jellyfin"', async () => {
    const app = createApp({ config: { ...mockConfig, services: [], network: null, jellyfin: { url: 'http://jf', apiKey: KEY } }, mock: false, dataDir: tmp(), fetchImpl: async () => new Response('', { status: 500 }), docker: {} });
    app.state.hosts = [];
    await app.tick().catch(() => {});
    const s = app.snapshot();
    expect(s.errors).toContain('jellyfin');
    expect(s.jellyfin.up).toBe(false);
  });
});
