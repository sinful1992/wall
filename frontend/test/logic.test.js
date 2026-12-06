import { describe, it, expect, vi } from 'vitest';
import * as L from '../src/lib/logic.js';

const TZ = 'Europe/London';
const at = (iso) => new Date(iso);

describe('dates and clock', () => {
  it('dayKey, addDays, clock, minutesOfDay across DST and zones', () => {
    expect(L.dayKey(at('2026-12-04T23:30:00Z'), TZ)).toBe('2026-12-04');
    expect(L.dayKey(at('2026-07-04T23:30:00Z'), TZ)).toBe('2026-07-05');
    expect(L.addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(L.clock(at('2026-07-01T17:42:00Z'), TZ)).toBe('18:42');
    expect(L.clock(at('2026-12-01T00:05:00Z'), TZ)).toBe('00:05');
    expect(L.minutesOfDay(at('2026-12-01T22:30:00Z'), TZ)).toBe(1350);
  });

  it('dayLabel', () => {
    expect(L.dayLabel('2026-12-04')).toEqual({ weekday: 'Friday', short: 'Fri', date: '4 December', shortDate: '4 Dec' });
  });

  it('night window: crosses midnight, same-day, empty', () => {
    const night = { start: '22:30', end: '06:30' };
    expect(L.inNightWindow(at('2026-12-01T22:29:00Z'), TZ, night)).toBe(false);
    expect(L.inNightWindow(at('2026-12-01T22:30:00Z'), TZ, night)).toBe(true);
    expect(L.inNightWindow(at('2026-12-02T03:00:00Z'), TZ, night)).toBe(true);
    expect(L.inNightWindow(at('2026-12-02T06:30:00Z'), TZ, night)).toBe(false);
    expect(L.inNightWindow(at('2026-12-02T13:00:00Z'), TZ, { start: '12:00', end: '14:00' })).toBe(true);
    expect(L.inNightWindow(at('2026-12-02T15:00:00Z'), TZ, { start: '12:00', end: '14:00' })).toBe(false);
    expect(L.inNightWindow(at('2026-12-02T15:00:00Z'), TZ, { start: '10:00', end: '10:00' })).toBe(false);
  });

  it('isNight: schedule, wake for two quiet minutes, idle timeout', () => {
    const night = { start: '22:30', end: '06:30', idleMinutes: 0 };
    const now = at('2026-12-01T23:00:00Z');
    const t = now.getTime();
    expect(L.isNight({ now, timeZone: TZ, night, lastTouch: t - 600_000, wokeAt: null })).toBe(true);
    expect(L.isNight({ now, timeZone: TZ, night, lastTouch: t - 1000, wokeAt: t - 1000 })).toBe(false);
    expect(L.isNight({ now, timeZone: TZ, night, lastTouch: t - 130_000, wokeAt: t - 130_000 })).toBe(true);
    const day = at('2026-12-01T12:00:00Z');
    expect(L.isNight({ now: day, timeZone: TZ, night, lastTouch: 0, wokeAt: null })).toBe(false);
    const idle = { ...night, idleMinutes: 10 };
    expect(L.isNight({ now: day, timeZone: TZ, night: idle, lastTouch: day.getTime() - 11 * 60_000, wokeAt: null })).toBe(true);
    expect(L.isNight({ now: day, timeZone: TZ, night: idle, lastTouch: day.getTime() - 60_000, wokeAt: null })).toBe(false);
  });
});

describe('events', () => {
  const events = [
    { id: 1, person: 'mum', title: 'Dentist', allDay: false, start: '2026-12-04T10:00:00Z', end: '2026-12-04T10:45:00Z' },
    { id: 2, person: null, title: 'Pizza', allDay: false, start: '2026-12-04T19:30:00Z', end: '2026-12-04T22:00:00Z' },
    { id: 3, person: 'dad', title: 'Trip', allDay: true, startDate: '2026-12-04', endDate: '2026-12-06' },
    { id: 4, person: 'sam', title: 'Overnight', allDay: false, start: '2026-12-04T22:00:00Z', end: '2026-12-05T09:00:00Z' },
    { id: 5, person: 'sam', title: 'Ends at midnight', allDay: false, start: '2026-12-04T23:00:00Z', end: '2026-12-05T00:00:00Z' },
    { id: 6, person: 'sam', title: 'Zero length', allDay: false, start: '2026-12-05T08:00:00Z', end: '2026-12-05T08:00:00Z' }
  ];

  it('eventsOn: day overlap, multi-day all-day, overnight, end exclusive, filter', () => {
    expect(L.eventsOn(events, '2026-12-04', TZ).map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
    expect(L.eventsOn(events, '2026-12-05', TZ).map((e) => e.id)).toEqual([3, 4, 6]);
    expect(L.eventsOn(events, '2026-12-06', TZ)).toEqual([]);
    expect(L.eventsOn(events, '2026-12-04', TZ, 'mum').map((e) => e.id)).toEqual([1, 2]);
  });

  it('timeLabel', () => {
    expect(L.timeLabel(events[0], '2026-12-04', TZ)).toBe('10:00');
    expect(L.timeLabel(events[2], '2026-12-05', TZ)).toBe('All day');
    expect(L.timeLabel(events[3], '2026-12-05', TZ)).toBe('All day');
  });

  it('personOf and tint', () => {
    const config = { people: [{ id: 'g', name: 'G', initial: 'G', color: '#3A5BC7' }], everyone: { name: 'Family', color: '#5E5A53' } };
    expect(L.personOf(config, 'g').initial).toBe('G');
    expect(L.personOf(config, null)).toEqual({ id: null, name: 'Family', initial: 'All', color: '#5E5A53' });
    expect(L.tint('#000000')).toBe('#E6E6E6');
    expect(L.tint('#3A5BC7', 0)).toBe('#3A5BC7');
  });

  it('fitList: fits, drops finished first, then +N more', () => {
    expect(L.fitList([1, 2], 3)).toEqual({ shown: [1, 2], more: 0 });
    expect(L.fitList([1, 2, 3, 4], 3, (x) => x < 3)).toEqual({ shown: [2, 3, 4], more: 0 });
    expect(L.fitList([1, 2, 3, 4, 5, 6], 3, (x) => x < 2)).toEqual({ shown: [2, 3], more: 3 });
    expect(L.fitList([1, 2, 3, 4], 3)).toEqual({ shown: [1, 2], more: 2 });
  });

  it('nextEvent: today, tomorrow, later in the week, none', () => {
    const now = at('2026-12-04T23:30:00Z');
    expect(L.nextEvent([{ allDay: false, title: 'Parkrun', start: '2026-12-05T09:00:00Z' }, { allDay: true, title: 'x' }], now, TZ)).toEqual({ title: 'Parkrun', when: '09:00' });
    expect(L.nextEvent([{ allDay: false, title: 'Late', start: '2026-12-04T23:45:00Z' }], now, TZ).when).toBe('23:45');
    expect(L.nextEvent([{ allDay: false, title: 'Yoga', start: '2026-12-08T18:30:00Z' }], now, TZ)).toEqual({ title: 'Yoga', when: 'Tue 18:30' });
    expect(L.nextEvent([{ allDay: false, title: 'Old', start: '2026-12-04T10:00:00Z' }], now, TZ)).toBeNull();
  });
});

describe('lab', () => {
  const svc = (id, status, extra = {}) => ({ id, name: id, group: 'G', host: 'h1', status, ms: 61, detail: '', since: null, restartable: true, ...extra });

  it('formatMs and serviceMeta', () => {
    expect(L.formatMs(null)).toBe('');
    expect(L.formatMs(61.2)).toBe('61 ms');
    expect(L.formatMs(2400)).toBe('2.4 s');
    expect(L.serviceMeta(svc('a', 'up'))).toMatchObject({ text: '61 ms', dot: L.INK.healthy });
    expect(L.serviceMeta(svc('a', 'slow', { ms: 2400 }))).toMatchObject({ text: '2.4 s', dot: L.INK.warning });
    expect(L.serviceMeta(svc('a', 'slow', { ms: null, detail: 'Starting' })).text).toBe('Starting');
    expect(L.serviceMeta(svc('a', 'down', { detail: 'Not responding' })).text).toBe('Not responding');
    expect(L.serviceMeta(svc('a', 'down')).text).toBe('Down');
    expect(L.serviceMeta(svc('a', 'restarting'))).toMatchObject({ text: 'Restarting…', dot: L.INK.restarting });
  });

  it('labSummary, groupStatus, isIssue', () => {
    expect(L.labSummary([svc('a', 'up'), svc('b', 'up')])).toMatchObject({ healthy: 2, total: 2, pill: 'All up', dot: L.INK.healthy });
    expect(L.labSummary([svc('a', 'up'), svc('b', 'slow')]).pill).toBe('1 warning');
    expect(L.labSummary([svc('a', 'down'), svc('b', 'slow')]).pill).toBe('2 warnings');
    expect(L.groupStatus([svc('a', 'up')])).toEqual({ text: 'All good', ink: L.INK.healthyText });
    expect(L.groupStatus([svc('a', 'down'), svc('b', 'slow'), svc('c', 'restarting')]).text).toBe('1 down · 1 slow · 1 restarting');
    expect(L.groupStatus([svc('c', 'restarting')]).ink).toBe(L.INK.restartingText);
    expect(L.isIssue(svc('a', 'up'))).toBe(false);
  });

  it('groupsView: config order, unknown groups last, host filter hides empty groups', () => {
    const list = [svc('a', 'up', { group: 'Media' }), svc('b', 'up', { group: 'Network', host: 'h2' }), svc('c', 'up', { group: 'Extra' })];
    expect(L.groupsView(list, ['Network', 'Media']).map((g) => g.name)).toEqual(['Network', 'Media', 'Extra']);
    expect(L.groupsView(list, ['Network', 'Media'], 'h2').map((g) => g.name)).toEqual(['Network']);
  });

  it('layoutGroups: tall card when a cell is free, else problems first and +N more', () => {
    const items = (n, bad = []) => Array.from({ length: n }, (_, i) => svc(`s${i}`, bad.includes(i) ? 'down' : 'up'));
    const five = [{ name: 'A', items: items(5) }, { name: 'B', items: items(2) }];
    const [a, b] = L.layoutGroups(five);
    expect(a).toMatchObject({ span: 2, more: 0 });
    expect(a.shown).toHaveLength(5);
    expect(b).toMatchObject({ span: 1, more: 0 });
    const full = Array.from({ length: 6 }, (_, i) => ({ name: `G${i}`, items: i === 0 ? items(6, [5]) : items(1) }));
    const g0 = L.layoutGroups(full)[0];
    expect(g0.span).toBe(1);
    expect(g0.shown.map((s) => s.id)).toEqual(['s5', 's0', 's1']);
    expect(g0.more).toBe(3);
    const huge = L.layoutGroups([{ name: 'H', items: items(12) }])[0];
    expect(huge).toMatchObject({ span: 2, more: 4 });
    expect(L.layoutGroups(Array.from({ length: 7 }, (_, i) => ({ name: `x${i}`, items: items(5) })))[0].span).toBe(1);
  });

  it('issueTitle and issueDetail', () => {
    expect(L.issueTitle(svc('Immich', 'slow'))).toBe('Immich is slow');
    expect(L.issueTitle(svc('X', 'slow', { detail: 'Starting' }))).toBe('X is starting');
    expect(L.issueTitle(svc('X', 'down'))).toBe('X is down');
    expect(L.issueTitle(svc('X', 'restarting'))).toBe('X is restarting');
    expect(L.issueDetail(svc('X', 'slow', { ms: 2400, since: '2026-12-04T22:31:00Z' }), TZ)).toBe('Responding in 2.4 s · since 22:31');
    expect(L.issueDetail(svc('X', 'down', { detail: 'Not responding' }), TZ)).toBe('Not responding');
    expect(L.issueDetail(svc('X', 'slow', { ms: null, detail: 'Starting' }), TZ)).toBe('Starting');
  });

  it('otherWarnings and labStatus', () => {
    const data = {
      lab: {
        services: [svc('a', 'up')],
        hosts: [
          { id: 'nas', name: 'nas', online: true, stats: [{ label: 'Disk', value: '86%', warn: true }, { label: 'Temp', value: '82°', warn: true }] },
          { id: 'pi', name: 'pi', online: false, stats: [] },
          { id: 'srv', name: 'srv', online: true, stats: [{ label: 'CPU', value: '91%', warn: true }, { label: 'Fan', value: '99%', warn: true }] },
          { id: 'ok', name: 'ok', online: true, stats: [{ label: 'RAM', value: '20%', warn: false }] }
        ]
      },
      errors: ['calendar', 'unknown']
    };
    const w = L.otherWarnings(data);
    expect(w.map((x) => x.title)).toEqual(['nas: disk nearly full, running hot', 'pi not reporting', 'srv: CPU busy, Fan high', 'Calendar feed not updating']);
    expect(w[0].detail).toBe('Disk 86% · Temp 82°');
    expect(L.labStatus(data)).toMatchObject({ healthy: 1, issues: 4, pill: '4 warnings', dot: L.INK.warning });
    expect(L.labStatus({ lab: { services: [svc('a', 'up')] } })).toMatchObject({ pill: 'All up' });
    expect(L.labStatus({ lab: { services: [svc('a', 'slow')], hosts: [] }, errors: [] }).pill).toBe('1 warning');
  });

  it('nightWarning', () => {
    const base = { lab: { services: [svc('Immich', 'slow')], hosts: [] }, errors: [] };
    expect(L.nightWarning(base)).toBe('Home lab: Immich slow');
    expect(L.nightWarning({ ...base, lab: { ...base.lab, services: [svc('X', 'down')] } })).toBe('Home lab: X down');
    expect(L.nightWarning({ ...base, lab: { ...base.lab, services: [svc('X', 'restarting')] } })).toBe('Home lab: X restarting');
    expect(L.nightWarning({ lab: { services: [], hosts: [] }, errors: ['weather'] })).toBe('Home lab: Weather not updating');
    expect(L.nightWarning({ lab: { services: [], hosts: [] }, errors: [] })).toBeNull();
  });

  it('agoText', () => {
    const now = at('2026-12-04T12:00:00Z');
    expect(L.agoText(null, now)).toBe('Not checked yet');
    expect(L.agoText('2026-12-04T11:59:40Z', now)).toBe('Checked 20 s ago');
    expect(L.agoText('2026-12-04T12:00:05Z', now)).toBe('Checked 0 s ago');
    expect(L.agoText('2026-12-04T11:55:00Z', now)).toBe('Checked 5 min ago');
    expect(L.agoText('2026-12-04T09:00:00Z', now)).toBe('Checked 3 h ago');
  });
});

describe('interaction and I/O', () => {
  it('swipeTarget: threshold, flick, edges', () => {
    expect(L.swipeTarget(0, -100, 1280, 1000)).toBe(0);
    expect(L.swipeTarget(0, -300, 1280, 1000)).toBe(1);
    expect(L.swipeTarget(0, -60, 1280, 50)).toBe(1); // flick
    expect(L.swipeTarget(1, 300, 1280, 1000)).toBe(0);
    expect(L.swipeTarget(0, 400, 1280, 1000)).toBe(0);
    expect(L.swipeTarget(1, -400, 1280, 0)).toBe(1);
  });

  function storage(init = {}) {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), m };
  }
  const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };

  it('takeToken: from URL (stored, removed from address bar), from storage, blocked storage', () => {
    const s = storage();
    const history = { replaceState: vi.fn() };
    expect(L.takeToken({ href: 'http://t/?token=abc&x=1#h' }, s, history)).toBe('abc');
    expect(s.m.get('wd-token')).toBe('abc');
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/?x=1#h');
    expect(L.takeToken({ href: 'http://t/' }, s, history)).toBe('abc');
    expect(L.takeToken({ href: 'http://t/?token=zz' }, throwing, history)).toBe('zz');
    expect(L.takeToken({ href: 'http://t/' }, throwing, history)).toBeNull();
  });

  it('loadState: caches good data, falls back when offline, survives bad storage', async () => {
    const s = storage();
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ v: 1 }) }));
    expect(await L.loadState(ok, s)).toEqual({ state: { v: 1 }, stale: false });
    const down = async () => { throw new Error('offline'); };
    expect(await L.loadState(down, s)).toEqual({ state: { v: 1 }, stale: true });
    expect(await L.loadState(async () => ({ ok: false, status: 502 }), s)).toEqual({ state: { v: 1 }, stale: true });
    expect(await L.loadState(down, storage())).toEqual({ state: null, stale: true });
    expect(await L.loadState(down, storage({ 'wd-state': '{bad' }))).toEqual({ state: null, stale: true });
    expect(await L.loadState(ok, throwing)).toEqual({ state: { v: 1 }, stale: false });
  });

  it('requestRestart and requestColor', async () => {
    const f = vi.fn(async () => ({ ok: true }));
    expect(await L.requestRestart(f, 'a b', 'tok')).toEqual({ ok: true });
    expect(f).toHaveBeenCalledWith('/api/restart/a%20b', { method: 'POST', headers: { 'x-device-token': 'tok' } });
    expect(await L.requestRestart(async () => ({ ok: false, status: 409, json: async () => ({ error: 'already restarting' }) }), 'a', null)).toEqual({ ok: false, status: 409, error: 'already restarting' });
    expect(await L.requestRestart(async () => ({ ok: false, status: 500, json: async () => ({}) }), 'a')).toMatchObject({ error: 'HTTP 500' });
    expect(await L.requestRestart(async () => ({ ok: false, status: 502, json: async () => { throw new Error('html'); } }), 'a')).toMatchObject({ error: 'HTTP 502' });
    const c = vi.fn(async () => ({ ok: false, status: 401 }));
    expect((await L.requestColor(c, { kind: 'person', id: 'g', color: '#000000' })).message).toContain('no device token');
    expect(c.mock.calls[0][1].headers['x-device-token']).toBe('');
    expect(await L.requestColor(async () => ({ ok: true }), {}, 't')).toEqual({ ok: true });
    expect((await L.requestColor(async () => ({ ok: false, status: 500 }), {}, 't')).message).toBe('Colour not saved (server said 500).');
    expect((await L.requestColor(async () => { throw new Error('offline'); }, {}, 't')).message).toContain('not reachable');
    expect(await L.requestRestart(async () => { throw new Error('offline'); }, 'a', 't')).toEqual({ ok: false, status: 0, error: 'the home server is not reachable' });
    expect(L.PALETTE).toHaveLength(12);
    expect(new Set(L.PALETTE).size).toBe(12);
  });
});

describe('networkView link break', () => {
  it('a link marked broken is amber even with both ends ok', () => {
    const v = L.networkView({ verdict: { ok: false, text: "Pi-hole can't reach DNS proxy" }, path: [
      { id: 'home', name: 'Home devices', ok: true, ms: null },
      { id: 'pihole', name: 'Pi-hole', ok: true, ms: 3 },
      { id: 'proxy', name: 'DNS proxy', ok: true, ms: 20, link: false },
      { id: 'upstream', name: 'Cloudflare', ok: true, ms: null }
    ], pihole: null, vpn: null, devices: null, containers: null, stale: [] }, new Date());
    expect(v.path.map((s) => s.lineOk)).toEqual([null, true, false, true]);
  });
});

// ---- Task 231: the Jellyfin page ----
describe('jellyfin page logic', () => {
  const now = new Date('2026-12-05T16:00:00Z');
  const stream = (o = {}) => ({ id: 'a', title: 'Film', device: 'TV', user: 'Dad', kind: 'video', positionS: 100, runtimeS: 1000, paused: false, method: 'direct', reasons: [], transcode: null, video: '4K', audio: 'DD 5.1', mbps: 20, subtitles: null, ...o });
  const base = (o = {}) => ({ up: true, checkedAt: now.toISOString(), streams: [stream()], playing: 1, transcoding: 0, more: 0, idle: [], today: null, recent: [], counts: null, tasks: [], server: null, ...o });

  it('clockText / sinceText', () => {
    expect(L.clockText(125)).toBe('2:05');
    expect(L.clockText(3725)).toBe('1:02:05');
    expect(L.clockText(0)).toBe('0:00');
    expect(L.clockText(-1)).toBe('');
    expect(L.clockText(null)).toBe('');
    expect(L.sinceText(null, now)).toBe('');
    expect(L.sinceText('2026-12-05T15:59:50Z', now)).toBe('just now');
    expect(L.sinceText('2026-12-05T15:30:00Z', now)).toBe('30 min ago');
    expect(L.sinceText('2026-12-05T13:00:00Z', now)).toBe('3 h ago');
    expect(L.sinceText('2026-12-04T14:00:00Z', now)).toBe('yesterday');
    expect(L.sinceText('2026-12-01T16:00:00Z', now)).toBe('4 days ago');
    expect(L.sinceText('2026-12-06T16:00:00Z', now)).toBe('just now'); // clock skew: never "in the future"
  });

  it('headline for playing, paused, nothing, down and unknown', () => {
    expect(L.jellyfinView(null, now)).toBeNull();
    expect(L.jellyfinView(base(), now).headline).toBe('1 playing now');
    expect(L.jellyfinView(base({ streams: [stream({ paused: true })], playing: 0 }), now).headline).toBe('Paused');
    expect(L.jellyfinView(base({ streams: [stream({ paused: true }), stream({ id: 'b', paused: true })], playing: 0 }), now).headline).toBe('2 paused');
    expect(L.jellyfinView(base({ streams: [], playing: 0 }), now).headline).toBe('Nothing playing');
    expect(L.jellyfinView(base({ up: false }), now)).toMatchObject({ headline: "Jellyfin isn't answering", tone: 'warn' });
    expect(L.jellyfinView(base({ up: null }), now)).toMatchObject({ headline: 'Checking Jellyfin…', tone: 'muted' });
    expect(L.jellyfinView(base({ transcoding: 2, more: 3, streams: [stream(), stream({ id: 'b', paused: true })] }), now).sub).toBe('2 transcoding · 1 paused · +3 more not shown');
  });

  it('progress moves on from when the data arrived, capped, and not when paused', () => {
    const at = now.getTime() - 30_000;
    const v = L.jellyfinView(base({ streams: [stream(), stream({ id: 'p', paused: true })] }), now, at);
    expect(v.streams[0]).toMatchObject({ time: '2:10 of 16:40', pct: 13, left: '15 min left' });
    expect(v.streams[1]).toMatchObject({ time: '1:40 of 16:40', left: '' });
    // offline for an hour: moves on by at most 2 minutes
    expect(L.jellyfinView(base(), now, now.getTime() - 3_600_000).streams[0].time).toBe('3:40 of 16:40');
    // never past the end, and no receive time = no movement
    expect(L.jellyfinView(base({ streams: [stream({ positionS: 990 })] }), now, at).streams[0]).toMatchObject({ time: '16:40 of 16:40', pct: 100 });
    expect(L.jellyfinView(base(), now).streams[0].time).toBe('1:40 of 16:40');
    // a receive time in the future (clock changed) does not run backwards
    expect(L.jellyfinView(base(), now, now.getTime() + 60_000).streams[0].time).toBe('1:40 of 16:40');
  });

  it('streams without a runtime or position', () => {
    const v = L.jellyfinView(base({ streams: [stream({ runtimeS: null }), stream({ id: 'b', positionS: null })] }), now, now.getTime());
    expect(v.streams[0]).toMatchObject({ time: '1:40', pct: null, left: '' });
    expect(v.streams[1]).toMatchObject({ time: '', pct: null });
  });

  it('how it plays: direct, transcode with reasons, audio-only conversion, unknown', () => {
    const v = L.jellyfinView(
      base({
        streams: [
          stream(),
          stream({ id: 't', method: 'transcode', reasons: ['HDR not supported'], transcode: { to: 'H.264 + AAC', hw: 'qsv', fps: 90 }, subtitles: 'English' }),
          stream({ id: 'a', method: 'audio', reasons: [], transcode: null }),
          stream({ id: 'u', method: null, video: null, audio: null, mbps: null })
        ]
      }),
      now
    );
    expect(v.streams[0]).toMatchObject({ how: '', quality: '4K · DD 5.1 · 20 Mbps', who: 'TV · Dad' });
    expect(v.streams[0].method.label).toBe('Direct play');
    expect(v.streams[1].how).toBe('HDR not supported · to H.264 + AAC · QSV hardware · 90 fps');
    expect(v.streams[1].quality).toContain('Subs: English');
    expect(v.streams[2]).toMatchObject({ how: '' });
    expect(v.streams[2].method.label).toBe('Audio converted');
    expect(v.streams[3]).toMatchObject({ method: null, quality: '' });
  });

  it('today, library, tasks and server lines', () => {
    const v = L.jellyfinView(
      base({
        today: { videos: 1, songs: 12, week: { videos: 40, songs: 300 }, devices: [{ device: 'TV', plays: 13 }], recent: [{ at: '2026-12-05T15:00:00Z', title: 'X', device: 'TV', kind: 'video' }] },
        counts: { movies: 1, series: 41, episodes: 4336, albums: 2, songs: 9 },
        tasks: [{ name: 'Scan', percent: 42 }, { name: 'Other', percent: null }],
        server: { version: '12.4.0', restartPending: true },
        recent: [{ id: 'r', title: 'New', addedAt: '2026-12-05T10:00:00Z' }, { id: 's', title: 'Show', addedAt: null }]
      }),
      now
    );
    expect(v.today.text).toBe('1 video and 12 songs today');
    expect(v.today.week).toBe('40 videos and 300 songs in the last 7 days');
    expect(v.today.recent[0].ago).toBe('1 h ago');
    expect(v.library).toEqual(['1 film', '41 shows', '4,336 episodes', '2 albums']);
    expect(v.tasks).toEqual(['Scan 42%', 'Other']);
    expect(v.server).toBe('Jellyfin 12.4.0 · restart pending');
    expect(v.recent.map((r) => r.ago)).toEqual(['6 h ago', '']);
    const quiet = L.jellyfinView(base({ today: { videos: 0, songs: 0, week: {}, devices: [], recent: [] } }), now);
    expect(quiet.today.text).toBe('Nothing watched yet today');
    expect(quiet.today.week).toBe('0 videos and 0 songs in the last 7 days');
    expect(L.jellyfinView(base({ streams: undefined, idle: undefined, recent: undefined, tasks: undefined }), now)).toMatchObject({ streams: [], idle: [], recent: [], tasks: [], library: null, today: null, server: '' });
  });

  it('shows at most 4 streams and counts the rest', () => {
    const many = Array.from({ length: 6 }, (_, i) => stream({ id: 's' + i, paused: i === 5 }));
    const v = L.jellyfinView(base({ streams: many, playing: 5, more: 2 }), now);
    expect(v.streams).toHaveLength(4);
    expect(v.sub).toBe('1 paused · +4 more not shown');
    expect(L.jellyfinView(base({ streams: many.map((s) => ({ ...s, paused: true })), playing: 0 }), now, null, 2).headline).toBe('6 paused');
  });

  it('pageLayout: Jellyfin is never a page', () => {
    expect(L.pageLayout(null).ids).toEqual(['calendar', 'lab']);
    expect(L.pageLayout({ network: {}, jellyfin: {} })).toMatchObject({ ids: ['calendar', 'lab', 'network'], count: 3 });
    expect(L.pageLayout({ network: null, jellyfin: {} }).index('network')).toBe(-1);
  });

  it('nowPlayingPill', () => {
    expect(L.nowPlayingPill(null)).toBeNull();
    expect(L.nowPlayingPill(base({ streams: [stream(), stream({ id: 'b', title: 'B' })], more: 2 }))).toEqual({ live: true, text: 'Film · TV', extra: '+3' });
    expect(L.nowPlayingPill(base({ streams: [stream({ paused: true })], today: { videos: 4 } }))).toEqual({ live: false, text: 'Jellyfin · 4 today', extra: '' });
    expect(L.nowPlayingPill(base({ up: false, today: null }))).toEqual({ live: false, text: 'Jellyfin', extra: '' });
  });
});

describe('Now playing takeover', () => {
  const t0 = Date.parse('2026-12-05T20:00:00Z');
  const s = (title, o = {}) => ({ id: title, device: 'TV', title, paused: false, kind: 'video', ...o });
  const jf = (streams, o = {}) => ({ up: true, streams, ...o });
  const step = (st, j, at, o = {}) => L.takeoverStep(st, j, { now: at, lastTouch: t0, night: false, returnMs: 120_000, ...o });

  it('opens by itself only after a minute without touches, for something playing', () => {
    let st = L.takeoverInit();
    st = step(st, jf([s('A')]), t0 + 30_000);
    expect(st.open).toBe(false);
    st = step(st, jf([s('A')]), t0 + 60_000);
    expect(st).toMatchObject({ open: true, by: 'auto', shown: { 'TV|A': t0 + 60_000 } });
    // paused-only never opens it
    expect(step(L.takeoverInit(), jf([s('P', { paused: true })]), t0 + 600_000).open).toBe(false);
  });

  it('ended: Finished for a minute, then closes; a new title in time keeps it open', () => {
    let st = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    st = step(st, jf([]), t0 + 70_000);
    expect(st).toMatchObject({ open: true, endedAt: t0 + 70_000 });
    expect(L.takeoverEndsIn(st, jf([]), t0 + 100_000)).toBe(30);
    expect(L.takeoverEndsIn(st, jf([s('B')]), t0 + 100_000)).toBeNull();
    const kept = step(st, jf([s('B')]), t0 + 100_000);
    expect(kept).toMatchObject({ open: true, endedAt: null });
    st = step(st, jf([]), t0 + 129_999);
    expect(st.open).toBe(true);
    st = step(st, jf([]), t0 + 130_000);
    expect(st).toMatchObject({ open: false, by: null, endedAt: null });
    expect(L.takeoverEndsIn(st, jf([]), t0 + 130_000)).toBeNull();
  });

  it('all paused: closes after 10 minutes, not one', () => {
    let st = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    st = step(st, jf([s('A', { paused: true })]), t0 + 61_000);
    st = step(st, jf([s('A', { paused: true })]), t0 + 61_000 + 9 * 60_000);
    expect(st.open).toBe(true);
    st = step(st, jf([s('A', { paused: true })]), t0 + 61_000 + 10 * 60_000);
    expect(st.open).toBe(false);
  });

  it('Back keeps the same titles away; a different title opens it again', () => {
    let st = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    st = L.takeoverClose(st, jf([s('A')]), t0 + 61_000);
    expect(st).toMatchObject({ open: false, dismissed: { 'TV|A': t0 + 61_000 } });
    st = step(st, jf([s('A')]), t0 + 600_000);
    expect(st.open).toBe(false);
    st = step(st, jf([s('A'), s('B', { device: 'Bedroom' })]), t0 + 700_000);
    expect(st.open).toBe(true);
  });

  it('Back survives the Next Up gap between episodes', () => {
    let st = step(L.takeoverInit(), jf([s('Severance')]), t0 + 60_000);
    st = L.takeoverClose(st, jf([s('Severance')]), t0 + 61_000);
    st = step(st, jf([]), t0 + 120_000); // between episodes
    st = step(st, jf([s('Severance')]), t0 + 180_000); // next episode, nobody touched the wall
    expect(st.open).toBe(false);
    // gone for 10 minutes: forgotten, so it may show again
    st = step(st, jf([]), t0 + 200_000);
    st = step(st, jf([]), t0 + 180_000 + L.TAKEOVER_FORGET_MS);
    expect(st.dismissed).toEqual({});
    st = step(st, jf([s('Severance')]), t0 + 181_000 + L.TAKEOVER_FORGET_MS);
    expect(st.open).toBe(true);
  });

  it('a shown title also survives a gap: no re-takeover for the next episode', () => {
    let st = step(L.takeoverInit(), jf([s('Show')]), t0 + 60_000);
    st = step(st, jf([]), t0 + 70_000);
    st = step(st, jf([]), t0 + 130_000); // Finished, back to the calendar
    expect(st.open).toBe(false);
    st = step(st, jf([s('Show')]), t0 + 200_000);
    expect(st.open).toBe(false);
  });

  it('music is one key per screen: Back lasts past the next song', () => {
    const song = (title) => s(title, { kind: 'audio', device: 'Kitchen' });
    expect(L.takeoverKey(song('One'))).toBe(L.takeoverKey(song('Two')));
    let st = step(L.takeoverInit(), jf([song('One')]), t0 + 60_000);
    st = L.takeoverClose(st, jf([song('One')]), t0 + 61_000);
    st = step(st, jf([song('Two')]), t0 + 300_000);
    expect(st.open).toBe(false);
  });

  it('a long Jellyfin outage closes it once nobody touches the wall', () => {
    let st = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    const down = { up: false, streams: [] };
    st = step(st, down, t0 + 70_000);
    expect(st).toMatchObject({ open: true, downAt: t0 + 70_000 });
    st = step(st, down, t0 + 129_999);
    expect(st.open).toBe(true);
    st = step(st, down, t0 + 130_000);
    expect(st.open).toBe(false);
    // a hand on the wall keeps it while down
    let held = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    held = step(held, down, t0 + 70_000, { lastTouch: t0 + 100_000 });
    held = step(held, down, t0 + 140_000, { lastTouch: t0 + 100_000 });
    expect(held.open).toBe(true);
    // back up: the outage clock resets
    held = step(held, jf([s('A')]), t0 + 150_000, { lastTouch: t0 + 100_000 });
    expect(held.downAt).toBeNull();
  });

  it('never opens itself in the night hours, even with the screen woken by a tap', () => {
    const st = step(L.takeoverInit(), jf([s('A')]), t0 + 70_000, { nightWindow: true });
    expect(st.open).toBe(false);
  });

  it('a title that started at night does not open the wall in the morning', () => {
    let st = step(L.takeoverInit(), jf([s('A')]), t0 + 70_000, { night: true });
    st = step(st, jf([s('A')]), t0 + 600_000); // morning, still playing
    expect(st.open).toBe(false);
    st = step(st, jf([s('A'), s('B')]), t0 + 610_000); // something new
    expect(st.open).toBe(true);
  });

  it('opened by hand: stays while playing; with nothing playing closes after the lab timeout without touches', () => {
    let st = L.takeoverOpen(L.takeoverInit(), jf([]), t0);
    expect(st).toMatchObject({ open: true, by: 'user' });
    st = step(st, jf([]), t0 + 60_000, { lastTouch: t0 });
    expect(st.open).toBe(true);
    expect(L.takeoverEndsIn(st, jf([]), t0 + 60_000)).toBeNull(); // no countdown when opened by hand
    st = step(st, jf([]), t0 + 119_000, { lastTouch: t0 + 10_000 });
    expect(st.open).toBe(true);
    st = step(st, jf([]), t0 + 180_000, { lastTouch: t0 + 10_000 });
    expect(st.open).toBe(false);
  });

  it('opened by hand, untouched, then playback ends: it does not close on the same tick', () => {
    let st = L.takeoverOpen(L.takeoverInit(), jf([s('A')]), t0);
    st = step(st, jf([s('A')]), t0 + 600_000);
    expect(st.open).toBe(true);
    st = step(st, jf([]), t0 + 601_000);
    expect(st.open).toBe(true);
    st = step(st, jf([]), t0 + 601_000 + 119_000);
    expect(st.open).toBe(true);
    st = step(st, jf([]), t0 + 601_000 + 120_000);
    expect(st.open).toBe(false);
  });

  it('night closes it and never opens it; Jellyfin down changes nothing else; no block resets', () => {
    const st = step(L.takeoverInit(), jf([s('A')]), t0 + 60_000);
    expect(step(st, jf([s('A')]), t0 + 61_000, { night: true }).open).toBe(false);
    expect(step(L.takeoverInit(), jf([s('A')]), t0 + 600_000, { night: true }).open).toBe(false);
    const down = step(st, { up: false, streams: [] }, t0 + 61_000);
    expect(step(down, { up: false, streams: [] }, t0 + 62_000)).toBe(down);
    expect(step(down, { up: null }, t0 + 62_000)).toBe(down);
    expect(step(st, null, t0 + 61_000)).toEqual(L.takeoverInit());
  });
});

describe('event notes', () => {
  it('fitList with weights: noted rows count more, +N more keeps one row', () => {
    const w = (x) => (x.n ? 1.3 : 1);
    const a = { n: 0 }, b = { n: 1 }, c = { n: 1 }, d = { n: 0 };
    expect(L.fitList([a, b, c, d], 5, () => false, w)).toEqual({ shown: [a, b, c, d], more: 0 }); // 4.6
    expect(L.fitList([a, b, c, d], 4, () => false, w)).toEqual({ shown: [a, b], more: 2 }); // 3 - one row for "+2 more"
    expect(L.fitList([a, b, c, d], 4, (x) => x === a, w)).toEqual({ shown: [b, c, d], more: 0 }); // dropping a past row is enough
    expect(L.fitList([b, b, b], 1.2, () => false, w)).toEqual({ shown: [], more: 3 });
    expect(L.fitList([], 0)).toEqual({ shown: [], more: 0 });
    expect(L.fitList([a, a], 1, () => true)).toEqual({ shown: [a], more: 0 });
  });

  it('todayRows: fixed 6/5 until measured, then from the card height', () => {
    expect(L.todayRows(0, false)).toBe(6);
    expect(L.todayRows(0, true)).toBe(5);
    expect(Math.floor(L.todayRows(570, false))).toBe(6); // 1280x800
    expect(Math.floor(L.todayRows(570, true))).toBe(5);
    expect(Math.floor(L.todayRows(506, true))).toBe(4); // 1280x736 with system bars
    expect(L.todayRows(50, true)).toBe(1);
  });

  it('noteLine: first line with text, else empty', () => {
    expect(L.noteLine('\n  \n  Bring PE kit \nand a towel')).toBe('Bring PE kit');
    for (const x of [undefined, null, '', '  \n ', 42, { a: 1 }]) expect(L.noteLine(x)).toBe('');
  });

  it('eventWhen: timed, untimed, over midnight, all-day and multi-day', () => {
    const ev = (start, end) => ({ allDay: false, start, end });
    expect(L.eventWhen(ev('2026-12-08T09:00:00Z', '2026-12-08T10:30:00Z'), TZ)).toBe('Tuesday 8 December · 09:00–10:30');
    expect(L.eventWhen(ev('2026-12-08T09:00:00Z', '2026-12-08T09:00:00Z'), TZ)).toBe('Tuesday 8 December · 09:00');
    expect(L.eventWhen({ allDay: false, start: '2026-12-08T09:00:00Z' }, TZ)).toBe('Tuesday 8 December · 09:00');
    expect(L.eventWhen(ev('2026-12-08T22:00:00Z', '2026-12-09T01:00:00Z'), TZ)).toBe('Tue 8 Dec 22:00 – Wed 9 Dec 01:00');
    expect(L.eventWhen(ev('2026-12-08T22:00:00Z', '2026-12-09T00:00:00Z'), TZ)).toBe('Tuesday 8 December · 22:00–00:00');
    expect(L.eventWhen(ev('2026-07-08T09:00:00Z', '2026-07-08T10:00:00Z'), TZ)).toBe('Wednesday 8 July · 10:00–11:00');
    expect(L.eventWhen({ allDay: true, startDate: '2026-12-10', endDate: '2026-12-11' }, TZ)).toBe('Thursday 10 December · All day');
    expect(L.eventWhen({ allDay: true, startDate: '2026-12-10', endDate: '2026-12-13' }, TZ)).toBe('Thu 10 Dec – Sat 12 Dec · All day');
    expect(L.eventWhen({ allDay: true, startDate: '2026-12-31', endDate: '2027-01-02' }, TZ)).toBe('Thu 31 Dec – Fri 1 Jan · All day');
  });
});
