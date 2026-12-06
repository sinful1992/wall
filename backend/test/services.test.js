import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eventsFromIcs, sortEvents, createCalendarSource } from '../src/calendar.js';
import { formatMs, httpCheck, containerStatus, createLedger, createHealth } from '../src/health.js';
import { createDocker } from '../src/docker.js';
import { mockConfig, createMockFetch, createMockDocker, mockEvents, mockHosts, mockNotes, mockWeather } from '../src/mock.js';
import ical from 'node-ical';

const tmp = () => mkdtempSync(join(tmpdir(), 'wd-'));

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:Europe/London
BEGIN:STANDARD
DTSTART:19701025T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T010000
TZOFFSETFROM:+0000
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:swim
SUMMARY:Swimming
LOCATION:Leisure centre
DTSTART;TZID=Europe/London:20261023T153000
DTEND;TZID=Europe/London:20261023T163000
RRULE:FREQ=WEEKLY;COUNT=4
EXDATE;TZID=Europe/London:20261106T153000
END:VEVENT
BEGIN:VEVENT
UID:trip
SUMMARY:Dad in London
DTSTART;VALUE=DATE:20261027
DTEND;VALUE=DATE:20261029
END:VEVENT
BEGIN:VEVENT
UID:gone
SUMMARY:Cancelled thing
STATUS:CANCELLED
DTSTART:20261026T100000Z
DTEND:20261026T110000Z
END:VEVENT
BEGIN:VEVENT
UID:blank
DTSTART:20261026T120000Z
END:VEVENT
BEGIN:VEVENT
UID:oneday
SUMMARY:Bin day
DTSTART;VALUE=DATE:20261026
END:VEVENT
END:VCALENDAR`;

describe('calendar', () => {
  const data = ical.sync.parseICS(ICS);
  const from = new Date('2026-10-20T00:00:00Z');
  const to = new Date('2026-11-20T00:00:00Z');

  it('expands recurrence with DST, EXDATE, all-day spans; skips cancelled', () => {
    const ev = sortEvents(eventsFromIcs(data, 'ella', from, to));
    const swims = ev.filter((e) => e.title === 'Swimming');
    // 23 Oct BST (14:30Z), 30 Oct GMT (15:30Z), 6 Nov excluded, 13 Nov GMT
    expect(swims.map((e) => e.start)).toEqual(['2026-10-23T14:30:00.000Z', '2026-10-30T15:30:00.000Z', '2026-11-13T15:30:00.000Z']);
    expect(swims[0]).toMatchObject({ person: 'ella', where: 'Leisure centre', allDay: false, end: '2026-10-23T15:30:00.000Z' });
    expect(ev.find((e) => e.title === 'Dad in London')).toMatchObject({ allDay: true, startDate: '2026-10-27', endDate: '2026-10-29' });
    expect(ev.find((e) => e.title === 'Bin day')).toMatchObject({ startDate: '2026-10-26', endDate: '2026-10-27' });
    expect(ev.find((e) => e.title === 'Busy')).toMatchObject({ start: '2026-10-26T12:00:00.000Z', end: '2026-10-26T12:00:00.000Z' });
    expect(ev.some((e) => e.title === 'Cancelled thing')).toBe(false);
  });

  it('ignores non-events and events that fail to expand', () => {
    const odd = { a: { type: 'VTODO' }, b: { type: 'VEVENT' }, c: null, d: { type: 'VEVENT', start: new Date('2026-10-21T10:00:00Z'), rrule: { between() { throw new Error('bad'); } } } };
    expect(eventsFromIcs(odd, 'x', from, to)).toEqual([]);
  });

  it('handles object-valued fields and all-day events with odd ends', () => {
    const start = new Date(2026, 9, 26);
    start.dateOnly = true;
    const end = new Date(2026, 9, 26);
    end.dateOnly = true;
    const ev = eventsFromIcs({ a: { type: 'VEVENT', datetype: 'date', start, end, summary: { val: 'Obj title' }, location: { val: 'Obj loc' } } }, null, from, to);
    expect(ev[0]).toMatchObject({ title: 'Obj title', where: 'Obj loc', startDate: '2026-10-26', endDate: '2026-10-27', person: null });
    const noEnd = eventsFromIcs({ a: { type: 'VEVENT', datetype: 'date', start, summary: { val: '' } } }, 'p', from, to);
    expect(noEnd[0]).toMatchObject({ title: 'Busy', endDate: '2026-10-27' });
  });

  it('sorts by start, all-day first on ties, then title', () => {
    const s = sortEvents([
      { title: 'b', allDay: false, start: '2026-10-26T00:00:00.000Z' },
      { title: 'z', allDay: true, startDate: '2026-10-26' },
      { title: 'a', allDay: false, start: '2026-10-26T00:00:00.000Z' },
      { title: 'early', allDay: false, start: '2026-10-25T09:00:00.000Z' }
    ]);
    expect(s.map((e) => e.title)).toEqual(['early', 'z', 'a', 'b']);
  });

  it('source: keeps last good events when a feed fails, reports errors', async () => {
    let fail = false;
    const fetchImpl = vi.fn(async (url) => {
      if (url === 'bad') return { ok: false, status: 404 };
      if (fail) throw new Error('offline');
      return { ok: true, text: async () => ICS };
    });
    const load = createCalendarSource({ people: [{ id: 'ella', name: 'Ella', calendars: ['good', 'bad'] }], fetchImpl });
    const now = new Date('2026-10-22T12:00:00Z');
    let r = await load(now);
    expect(r.events.length).toBeGreaterThan(0);
    expect(r.errors).toEqual(['Ella calendar 2: HTTP 404']);
    const before = r.events.length;
    fail = true;
    r = await load(now);
    expect(r.events.length).toBe(before);
    expect(r.errors[0]).toBe('Ella calendar 1: offline');
  });

  it('source: a 200 that is not a calendar keeps the last good events and reports it', async () => {
    let body = ICS;
    const load = createCalendarSource({ people: [{ id: 'e', name: 'Ella', calendars: ['u'] }], fetchImpl: async () => ({ ok: true, text: async () => body }) });
    const now = new Date('2026-10-22T12:00:00Z');
    const good = (await load(now)).events.length;
    expect(good).toBeGreaterThan(0);
    for (body of ['<html>Sign in</html>', '']) {
      const r = await load(now);
      expect(r.events.length).toBe(good);
      expect(r.errors).toEqual(['Ella calendar 1: reply is not a calendar']);
    }
  });

  it('source: default clock', async () => {
    const load = createCalendarSource({ people: [], fetchImpl: vi.fn() });
    expect(await load()).toEqual({ events: [], errors: [] });
  });
});

describe('health checks', () => {
  it('formatMs', () => {
    expect(formatMs(61.4)).toBe('61 ms');
    expect(formatMs(2400)).toBe('2.4 s');
  });

  it('httpCheck: up, slow, 5xx, timeout, unreachable, measured time', async () => {
    const check = { url: 'http://x', slowMs: 1500, timeoutMs: 1000 };
    expect(await httpCheck(check, async () => ({ status: 200, latencyMs: 40 }))).toEqual({ status: 'up', ms: 40, detail: '' });
    expect(await httpCheck(check, async () => ({ status: 401, latencyMs: 2400 }))).toEqual({ status: 'slow', ms: 2400, detail: 'Responding in 2.4 s' });
    expect(await httpCheck(check, async () => ({ status: 502, latencyMs: 10, body: { cancel: async () => {} } }))).toMatchObject({ status: 'down', detail: 'HTTP 502' });
    const timeout = Object.assign(new Error('t'), { name: 'TimeoutError' });
    expect(await httpCheck(check, async () => { throw timeout; })).toEqual({ status: 'down', ms: null, detail: 'Not responding' });
    expect(await httpCheck(check, async () => { throw Object.assign(new Error('a'), { name: 'AbortError' }); })).toMatchObject({ detail: 'Not responding' });
    expect(await httpCheck(check, async () => { throw new Error('ECONNREFUSED'); })).toMatchObject({ detail: 'Unreachable' });
    expect(await httpCheck(check, async () => { throw null; })).toMatchObject({ detail: 'Unreachable' });
    let t = 0;
    expect((await httpCheck(check, async () => ({ status: 200 }), () => (t += 100))).ms).toBe(100);
  });

  it('containerStatus', () => {
    expect(containerStatus({ exists: false })).toMatchObject({ status: 'down', detail: 'Container missing' });
    expect(containerStatus({ exists: true, running: false })).toMatchObject({ detail: 'Container stopped' });
    expect(containerStatus({ exists: true, running: true, health: 'unhealthy' })).toMatchObject({ status: 'down' });
    expect(containerStatus({ exists: true, running: true, health: 'starting' })).toMatchObject({ status: 'slow', detail: 'Starting' });
    expect(containerStatus({ exists: true, running: true, health: null })).toMatchObject({ status: 'up' });
  });

  it('ledger: 30-day percentage, prunes old hours, survives restarts and bad files', () => {
    const d = tmp();
    const path = join(d, 'uptime.json');
    let now = Date.UTC(2026, 0, 1);
    const l = createLedger(path, () => now);
    expect(l.percent()).toBeNull();
    l.record(9, 10);
    l.record(10, 10);
    expect(l.percent()).toBe(95);
    expect(createLedger(path, () => now).percent()).toBe(95);
    now += 31 * 86_400_000;
    l.record(1, 1);
    expect(l.percent()).toBe(100);
    writeFileSync(path, 'garbage');
    expect(createLedger(path).percent()).toBeNull();
    const ro = tmp();
    chmodSync(ro, 0o500);
    const unwritable = createLedger(join(ro, 'u.json'));
    expect(() => unwritable.record(1, 1)).not.toThrow();
    createLedger(null).record(1, 2);
  });

  const svc = (o) => ({ id: 'jf', name: 'Jellyfin', group: 'Media', host: 'srv', container: 'jellyfin', restart: true, check: { url: 'http://x', slowMs: 1500, timeoutMs: 1000 }, ...o });

  it('createHealth: combines container + HTTP, tracks since, restarting until next check', async () => {
    let now = Date.UTC(2026, 11, 4, 22, 31);
    let reply = { status: 200, latencyMs: 2400 };
    const docker = { inspect: vi.fn(async () => ({ exists: true, running: true, health: null })) };
    const h = createHealth({ services: [svc()], docker, fetchImpl: async () => reply, now: () => now });
    expect(h.snapshot()).toEqual({ checkedAt: null, services: [] });
    let r = await h.run();
    expect(r.services[0]).toMatchObject({ status: 'slow', ms: 2400, since: '2026-12-04T22:31:00.000Z', restartable: true });
    now += 60_000;
    r = await h.run();
    expect(r.services[0].since).toBe('2026-12-04T22:31:00.000Z');
    h.markRestarting('jf');
    expect(h.isRestarting('jf')).toBe(true);
    expect(h.snapshot().services[0].status).toBe('restarting');
    r = await h.run();
    expect(r.services[0].status).toBe('restarting'); // restart still running
    h.markRestarted('jf');
    h.markRestarted('nope');
    expect(h.isRestarting('jf')).toBe(false);
    r = await h.run();
    expect(r.services[0].status).toBe('slow'); // the first check after the restart ended shows the real state
    reply = { status: 200, latencyMs: 50 };
    r = await h.run();
    expect(r.services[0]).toMatchObject({ status: 'up', ms: 50, since: null });
    expect(h.uptime()).toBe(100);
  });

  it('createHealth: stopped container skips HTTP; docker errors; HTTP-only and container-only', async () => {
    const fetchImpl = vi.fn(async () => ({ status: 200, latencyMs: 10 }));
    const stopped = createHealth({ services: [svc()], docker: { inspect: async () => ({ exists: true, running: false }) }, fetchImpl });
    expect((await stopped.run()).services[0]).toMatchObject({ status: 'down', detail: 'Container stopped' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const broken = createHealth({ services: [svc()], docker: { inspect: async () => { throw new Error('sock'); } }, fetchImpl });
    expect((await broken.run()).services[0]).toMatchObject({ status: 'down', detail: 'Docker unavailable' });
    const starting = createHealth({ services: [svc()], docker: { inspect: async () => ({ exists: true, running: true, health: 'starting' }) }, fetchImpl });
    expect((await starting.run()).services[0]).toMatchObject({ status: 'slow', detail: 'Starting', ms: 10 });
    const httpOnly = createHealth({ services: [svc({ container: null, restart: false })], docker: null, fetchImpl });
    expect((await httpOnly.run()).services[0]).toMatchObject({ status: 'up', ms: 10 });
    const ctrOnly = createHealth({ services: [svc({ check: null })], docker: { inspect: async () => ({ exists: true, running: true }) } });
    expect((await ctrOnly.run()).services[0]).toMatchObject({ status: 'up', ms: null });
  });
});

describe('docker client', () => {
  function fakeRequest(status, body = '', { error, timeout } = {}) {
    const calls = [];
    const request = (opts, cb) => {
      calls.push(opts);
      const req = new EventEmitter();
      req.end = () => {
        if (error) return req.emit('error', new Error(error));
        if (timeout) return req.emit('timeout');
        const res = new EventEmitter();
        res.statusCode = status;
        res.setEncoding = () => {};
        cb(res);
        res.emit('data', body);
        res.emit('end');
      };
      req.destroy = (err) => req.emit('error', err);
      return req;
    };
    return { request, calls };
  }

  it('inspect: running/health, missing, errors', async () => {
    const ok = fakeRequest(200, JSON.stringify({ State: { Running: true, Health: { Status: 'healthy' }, StartedAt: 'x' } }));
    expect(await createDocker({ request: ok.request }).inspect('jellyfin')).toEqual({ exists: true, running: true, health: 'healthy', startedAt: 'x' });
    expect(ok.calls[0]).toMatchObject({ socketPath: '/var/run/docker.sock', method: 'GET', path: '/containers/jellyfin/json' });
    expect(await createDocker({ request: fakeRequest(200, '{}').request }).inspect('a')).toEqual({ exists: true, running: false, health: null, startedAt: null });
    expect(await createDocker({ request: fakeRequest(404).request }).inspect('a')).toMatchObject({ exists: false });
    await expect(createDocker({ request: fakeRequest(500).request }).inspect('a')).rejects.toThrow('HTTP 500');
    await expect(createDocker({ request: fakeRequest(0, '', { error: 'ENOENT' }).request }).inspect('a')).rejects.toThrow('ENOENT');
    await expect(createDocker({ request: fakeRequest(0, '', { timeout: true }).request }).inspect('a')).rejects.toThrow('docker timeout');
  });

  it('restart: only POST restart, validates names', async () => {
    const ok = fakeRequest(204);
    await createDocker({ socketPath: '/s', request: ok.request }).restart('n8n-n8n-1');
    expect(ok.calls[0]).toMatchObject({ socketPath: '/s', method: 'POST', path: '/containers/n8n-n8n-1/restart?t=20' });
    await expect(createDocker({ request: fakeRequest(404, 'no such').request }).restart('x')).rejects.toThrow('HTTP 404 no such');
    const d = createDocker({ request: ok.request });
    for (const bad of ['../etc', 'a/b', '', undefined, 'x?y']) await expect(d.restart(bad)).rejects.toThrow('bad container name');
  });

  it('a reply that starts and then drops rejects instead of hanging', async () => {
    for (const how of ['aborted', 'close', 'error']) {
      const request = (opts, cb) => {
        const req = new EventEmitter();
        req.end = () => {
          const res = new EventEmitter();
          res.statusCode = 200;
          res.complete = false;
          res.setEncoding = () => {};
          cb(res);
          res.emit('data', '{"State":');
          res.emit(how, how === 'error' ? new Error('reset') : undefined);
        };
        req.destroy = () => {};
        return req;
      };
      await expect(createDocker({ request }).inspect('a')).rejects.toThrow(how === 'error' ? 'reset' : 'docker connection dropped');
    }
  });

  it('a call that never finishes hits the overall deadline', async () => {
    const request = () => {
      const req = new EventEmitter();
      req.end = () => {};
      req.destroy = (err) => req.emit('error', err);
      return req;
    };
    await expect(createDocker({ request, deadlineMs: 20 }).restart('a')).rejects.toThrow('docker timeout');
  });

  it('default request uses node http (fails cleanly without a socket)', async () => {
    await expect(createDocker({ socketPath: '/nonexistent.sock' }).inspect('a')).rejects.toThrow();
  });
});

describe('mock', () => {
  it('reproduces the design sample', () => {
    expect(mockConfig.services).toHaveLength(12);
    expect(mockConfig.services.find((s) => s.id === 'vw').restart).toBe(false);
    const ev = mockEvents(new Date('2026-12-04T18:42:00Z'));
    expect(ev.filter((e) => e.start?.startsWith('2026-12-04'))).toHaveLength(5);
    expect(ev.find((e) => e.allDay)).toMatchObject({ startDate: '2026-12-08', endDate: '2026-12-09' });
    expect(mockNotes(new Date('2026-12-04T12:00:00Z'))[0].weekday).toBe(5);
    expect(mockHosts()[1].stats[1]).toMatchObject({ label: 'Disk', warn: true });
    expect(mockWeather().temp).toBe(7);
    expect(mockEvents().length).toBe(17);
    expect(mockNotes()).toHaveLength(1);
  });

  it('mock fetch and docker: Immich recovers after restart', async () => {
    const restarted = new Set();
    const f = createMockFetch(mockConfig.services, restarted, 0);
    expect((await f('http://mock.invalid/immich')).latencyMs).toBe(2400);
    expect((await f('http://mock.invalid/unknown')).latencyMs).toBe(50);
    const d = createMockDocker(restarted, 0);
    expect((await d.inspect('immich')).running).toBe(true);
    await d.restart('immich');
    expect((await f('http://mock.invalid/immich')).latencyMs).toBe(70);
    expect((await createMockFetch(mockConfig.services, new Set())('http://mock.invalid/npm')).latencyMs).toBe(9);
  }, 10_000);
});
