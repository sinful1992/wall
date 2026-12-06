import { describe, it, expect, vi } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalise, loadConfig, resolveSecret, ConfigError, DEFAULT_NETWORKS } from '../src/config.js';
import { createAllow, cleanIp, parseCidr, createHostCheck } from '../src/net.js';
import { tzOffset, zonedTime, dateKey, addDays, weekday, notesFor } from '../src/time.js';
import { describe as wmo, weatherUrl, parseWeather, createWeatherSource } from '../src/weather.js';
import { createSettings } from '../src/settings.js';
import {
  cpuTimes, cpuPercent, memPercent, dfPercent, firstNumber, formatUptime, sections, stat3, readTemp, createHosts
} from '../src/hosts.js';

const TOKEN = 'abcdefghijklmnop';
const tmp = () => mkdtempSync(join(tmpdir(), 'wd-'));

describe('config', () => {
  const base = { deviceToken: TOKEN };

  it('fills defaults', () => {
    const c = normalise(base);
    expect(normalise(base, {}).timezone).toBe('UTC');
    expect(normalise(base, { TZ: 'Asia/Tokyo' }).timezone).toBe('Asia/Tokyo');
    expect(normalise(base, { TZ: 'EST5EDT,M3.2.0,M11.1.0' }).timezone).toBe('UTC');
    expect(normalise(base, { TZ: 'Not/AZone' }).timezone).toBe('UTC');
    expect(normalise({ ...base, timezone: 'Europe/Vilnius' }, { TZ: 'Asia/Tokyo' }).timezone).toBe('Europe/Vilnius');
    expect(c.pollSeconds).toBe(30);
    expect(c.night).toEqual({ start: '22:30', end: '06:30', idleMinutes: 0 });
    expect(c.allowNetworks).toEqual(DEFAULT_NETWORKS);
    expect(c.allowHosts).toEqual([]);
    expect(normalise({ ...base, allowHosts: ['home-server'] }).allowHosts).toEqual(['home-server']);
    expect(c.everyone).toEqual({ name: 'Everyone', color: '#5E5A53', calendars: [], showNotes: true });
    expect(c.groups).toEqual([]);
  });

  it('reads the device token from the environment by default', () => {
    expect(normalise({}, { DEVICE_TOKEN: TOKEN }).deviceToken).toBe(TOKEN);
    expect(() => normalise({}, {})).toThrow('DEVICE_TOKEN is not set');
  });

  it('skips a calendar whose env variable is not set, with a warning, instead of stopping', () => {
    const raw = {
      ...base,
      everyone: { calendars: ['env:CAL_FAMILY', 'https://plain.example/a.ics'] },
      people: [{ id: 'alex', color: '#123456', calendars: ['env:CAL_ALEX', 'env:CAL_SET'] }]
    };
    const c = normalise(raw, { CAL_SET: 'https://set.example/b.ics', CAL_ALEX: '' });
    expect(c.everyone.calendars).toEqual(['https://plain.example/a.ics']);
    expect(c.people[0].calendars).toEqual(['https://set.example/b.ics']);
    expect(c.warnings).toEqual([
      'everyone: calendar env:CAL_FAMILY skipped (environment variable CAL_FAMILY is not set; add it to secrets.env)',
      'people[0]: calendar env:CAL_ALEX skipped (environment variable CAL_ALEX is not set; add it to secrets.env)'
    ]);
    expect(normalise(base, {}).warnings).toEqual([]);
    expect(normalise({ ...base, everyone: { calendars: [] } }, {}).everyone.calendars).toEqual([]);
    expect(() => normalise({ ...base, everyone: { calendars: 'env:X' } }, {})).toThrow('everyone: calendars must be a list');
    expect(() => normalise({ ...base, people: [{ id: 'a', color: '#123456', calendars: { a: 1 } }] }, {})).toThrow('people[0]: calendars must be a list');
    // the device token stays required
    expect(() => normalise({ everyone: { calendars: ['env:CAL_FAMILY'] } }, {})).toThrow('DEVICE_TOKEN is not set');
  });

  it('starts from an unedited copy of config.example.yaml with only DEVICE_TOKEN set', () => {
    const c = loadConfig(join(import.meta.dirname, '../../config.example.yaml'), { DEVICE_TOKEN: TOKEN });
    expect(c.everyone.calendars).toEqual([]);
    expect(c.warnings.some((w) => w.includes('CAL_FAMILY'))).toBe(true);
  });

  it('resolveSecret passes plain values and non-strings through', () => {
    expect(resolveSecret('https://x')).toBe('https://x');
    expect(resolveSecret(5)).toBe(5);
    expect(resolveSecret('env:A', { A: 'v' })).toBe('v');
  });

  it('parses people, notes, hosts, services and group order', () => {
    const c = normalise(
      {
        ...base,
        location: { latitude: 51.5, longitude: -0.1 },
        everyone: { name: 'Family', color: '#112233', calendars: ['env:FAM'] },
        people: [{ id: 'g', name: 'Alex', color: '#3a5bc7', calendars: ['env:CAL'] }, { id: 'k', color: '#C0641A' }],
        notes: [{ weekday: 'Thursday', label: 'Bins:', text: 'blue', everyWeeks: 2, anchor: '2026-12-03' }, { weekday: 'mon' }],
        hosts: [{ id: 'srv', kind: 'Ubuntu', disk: '/' }, { id: 'nas', source: 'file', color: '#13867A' }],
        groups: ['Network', 'Nope'],
        services: [
          { id: 'jf', name: 'Jellyfin', group: 'Media', host: 'srv', container: 'jellyfin', restart: true, check: { url: 'http://x:8096/health' } },
          { id: 'ph', group: 'Network', check: { url: 'https://y', slowMs: 900, timeoutMs: 2000 } },
          { id: 'c', group: 'Other', container: 'c' }
        ]
      },
      { CAL: 'https://cal', FAM: 'https://fam' }
    );
    expect(c.everyone).toEqual({ name: 'Family', color: '#112233', calendars: ['https://fam'], showNotes: true });
    expect(c.people[0]).toEqual({ id: 'g', name: 'Alex', initial: 'A', color: '#3A5BC7', calendars: ['https://cal'], showNotes: true });
    expect(c.people[1]).toMatchObject({ name: 'k', initial: 'K', calendars: [] });
    expect(c.notes[0]).toEqual({ label: 'Bins:', text: 'blue', weekday: 4, everyWeeks: 2, anchor: '2026-12-03' });
    expect(c.notes[1]).toMatchObject({ weekday: 1, everyWeeks: 1, anchor: null });
    expect(c.hosts[0]).toMatchObject({ id: 'srv', name: 'srv', source: 'local', color: '#5E5A53', disk: '/' });
    expect(c.hosts[1]).toMatchObject({ source: 'file', disk: null });
    expect(c.services[0]).toMatchObject({ restart: true, check: { slowMs: 1500, timeoutMs: 5000 } });
    expect(c.services[1]).toMatchObject({ name: 'ph', host: null, container: null, restart: false, check: { slowMs: 900, timeoutMs: 2000 } });
    expect(c.services[2].check).toBeNull();
    expect(c.groups).toEqual(['Network', 'Media', 'Other']);
  });

  it.each([
    [null, 'file is empty'],
    [{ ...base, pollSeconds: 2 }, 'pollSeconds'],
    [{ ...base, labReturnSeconds: 5 }, 'labReturnSeconds'],
    [{ ...base, night: { start: '25:00' } }, 'HH:MM'],
    [{ ...base, night: { idleMinutes: -1 } }, 'idleMinutes'],
    [{ deviceToken: 'short' }, 'at least 16'],
    [{ ...base, location: { latitude: 'x' } }, 'latitude'],
    [{ ...base, everyone: { color: 'blue' } }, 'colour'],
    [{ ...base, people: [{ id: 'A B', color: '#000000' }] }, 'id must be'],
    [{ ...base, people: [{ id: 'a', color: '#000000' }, { id: 'a', color: '#000000' }] }, 'duplicate'],
    [{ ...base, notes: [{ weekday: 'xyz' }] }, 'weekday'],
    [{ ...base, notes: [{ weekday: 'mon', everyWeeks: 0 }] }, 'everyWeeks'],
    [{ ...base, notes: [{ weekday: 'mon', everyWeeks: 2 }] }, 'anchor'],
    [{ ...base, hosts: [{ id: 'h', source: 'ssh' }] }, 'local or file'],
    [{ ...base, services: [{ id: 's' }] }, 'group is required'],
    [{ ...base, services: [{ id: 's', group: 'g', host: 'zz', container: 'c' }] }, 'unknown host'],
    [{ ...base, services: [{ id: 's', group: 'g' }] }, 'check.url or container'],
    [{ ...base, services: [{ id: 's', group: 'g', restart: true, check: { url: 'http://x' } }] }, 'restart needs container'],
    [{ ...base, services: [{ id: 's', group: 'g', check: { url: 'ftp://x' } }] }, 'http(s)']
  ])('rejects bad config %#', (raw, msg) => {
    expect(() => normalise(raw)).toThrow(msg);
    expect(() => normalise(raw)).toThrow(ConfigError);
  });

  it('loads YAML from disk and reports a missing file', () => {
    const d = tmp();
    writeFileSync(join(d, 'c.yaml'), `deviceToken: ${TOKEN}\ntimezone: Europe/Vilnius\n`);
    expect(loadConfig(join(d, 'c.yaml')).timezone).toBe('Europe/Vilnius');
    expect(() => loadConfig(join(d, 'missing.yaml'))).toThrow('cannot read');
  });
});

describe('net', () => {
  const allowed = createAllow(DEFAULT_NETWORKS);
  it.each([
    ['192.168.0.50', true],
    ['::ffff:192.168.0.50', true],
    ['100.101.254.24', true],
    ['127.0.0.1', true],
    ['::1', true],
    ['10.2.3.4', true],
    ['172.20.0.5', true],
    ['8.8.8.8', false],
    ['100.128.0.1', false],
    ['2001:db8::1', false],
    ['fe80::1%eth0', false],
    ['', false],
    [undefined, false],
    ['not-an-ip', false]
  ])('%s allowed=%s', (ip, ok) => expect(allowed(ip)).toBe(ok));

  it('handles v6 networks, full addresses and /0', () => {
    expect(createAllow(['fd00::/8'])('fd12:3456::1')).toBe(true);
    expect(createAllow(['2001:db8:0:0:0:0:0:1'])('2001:db8::1')).toBe(true);
    expect(createAllow(['0.0.0.0/0'])('1.2.3.4')).toBe(true);
    expect(cleanIp('fe80::1%eth0')).toBe('fe80::1');
  });

  it('host check: IPs, localhost, configured names only', () => {
    const ok = createHostCheck(['Home-Server']);
    expect(ok('192.168.0.50:8226')).toBe(true);
    expect(ok('[fe80::1]:8226')).toBe(true);
    expect(ok('home-server')).toBe(true);
    expect(ok('LOCALHOST:1')).toBe(true);
    expect(ok('evil.example')).toBe(false);
    expect(ok('192.168.0.50.nip.io')).toBe(false);
    expect(ok(undefined)).toBe(false);
    expect(createHostCheck()('localhost')).toBe(true);
  });

  it.each(['nope/8', '10.0.0.0/33', '10.0.0.0/x', '192.168.1.0/', '10.0.0.0/ 8', '10.0.0.0/8.5', '10.0.0.0/-1', '::/129', '10.0.0.0/0008'])('rejects %s', (c) => expect(() => parseCidr(c)).toThrow('bad network'));
});

describe('time', () => {
  it('converts London wall time across DST', () => {
    expect(zonedTime('2026-07-01', '09:00', 'Europe/London').toISOString()).toBe('2026-07-01T08:00:00.000Z');
    expect(zonedTime('2026-12-01', '09:00', 'Europe/London').toISOString()).toBe('2026-12-01T09:00:00.000Z');
    expect(zonedTime('2026-03-29', '12:00', 'Europe/London').toISOString()).toBe('2026-03-29T11:00:00.000Z');
    expect(tzOffset(new Date('2026-07-01T00:00:00Z'), 'Europe/Vilnius')).toBe(3 * 3600_000);
  });

  it('date helpers', () => {
    expect(dateKey(new Date('2026-12-04T23:30:00Z'), 'Europe/Vilnius')).toBe('2026-12-05');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekday('2026-12-06')).toBe(0);
  });

  it('notes: weekly and fortnightly with anchor', () => {
    const weekly = { label: 'Bins', text: 'x', weekday: 4, everyWeeks: 1, anchor: null };
    const fortnight = { label: 'Glass', text: 'y', weekday: 4, everyWeeks: 2, anchor: '2026-12-03' };
    expect(notesFor([weekly], '2026-12-01').map((n) => n.date)).toEqual(['2026-12-03']);
    expect(notesFor([fortnight], '2026-12-03', 21).map((n) => n.date)).toEqual(['2026-12-03', '2026-12-17']);
    expect(notesFor([fortnight], '2026-11-01', 14).map((n) => n.date)).toEqual(['2026-11-05']);
  });
});

describe('weather', () => {
  it('maps WMO codes', () => {
    expect(wmo(0)).toEqual({ label: 'Clear', icon: 'clear' });
    expect(wmo(61).label).toBe('Light rain');
    expect(wmo(95).icon).toBe('storm');
    expect(wmo(1234)).toEqual({ label: 'Unknown', icon: 'cloud' });
  });

  it('builds the URL and parses replies', () => {
    expect(weatherUrl({ latitude: 1, longitude: 2 }, 'Europe/London')).toContain('latitude=1&longitude=2');
    expect(parseWeather({ current: { temperature_2m: 6.6, weather_code: 61, is_day: 1 }, daily: { temperature_2m_max: [9.4], temperature_2m_min: [3.6] } })).toEqual({
      temp: 7, condition: 'Light rain', icon: 'rain', high: 9, low: 4
    });
    expect(parseWeather({ current: { temperature_2m: 2, weather_code: 0, is_day: 0 } })).toMatchObject({ icon: 'night', high: 2, low: 2 });
    expect(() => parseWeather({})).toThrow('no current weather');
  });

  it('source: none without location, errors on HTTP failure', async () => {
    expect(await createWeatherSource({ location: null })()).toBeNull();
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ current: { temperature_2m: 1, weather_code: 3 } }) }));
    expect((await createWeatherSource({ location: { latitude: 1, longitude: 1 }, timezone: 'UTC', fetchImpl: ok })()).condition).toBe('Cloudy');
    const bad = async () => ({ ok: false, status: 503 });
    await expect(createWeatherSource({ location: { latitude: 1, longitude: 1 }, timezone: 'UTC', fetchImpl: bad })()).rejects.toThrow('503');
  });
});

describe('settings', () => {
  const config = { everyone: { name: 'E', color: '#5E5A53' }, people: [{ id: 'g', color: '#3A5BC7' }], hosts: [{ id: 'nas', color: '#13867A' }] };

  it('saves colours to disk and lays them over config', () => {
    const d = tmp();
    const path = join(d, 'settings.json');
    const s = createSettings(path);
    expect(s.setColor(config, { kind: 'person', id: 'g', color: '#c2366f' })).toBeNull();
    expect(s.setColor(config, { kind: 'everyone', color: '#111111' })).toBeNull();
    expect(s.setColor(config, { kind: 'host', id: 'nas', color: '#222222' })).toBeNull();
    const again = createSettings(path).apply(config);
    expect(again.people[0].color).toBe('#C2366F');
    expect(again.everyone.color).toBe('#111111');
    expect(again.hosts[0].color).toBe('#222222');
    expect(JSON.parse(readFileSync(path, 'utf8')).people.g).toBe('#C2366F');
  });

  it('drops malformed entries from a hand-edited file', () => {
    const d = tmp();
    const path = join(d, 's.json');
    for (const body of ['{"people":"x","hosts":[1],"everyone":{"a":1}}', 'null', '"x"', '{"people":{"g":"red","k":"#123456"},"everyone":"#ABCDEF"}']) {
      writeFileSync(path, body);
      const s = createSettings(path);
      const look = s.apply(config);
      expect(look.people[0].color).toMatch(/^#[0-9A-F]{6}$/);
      expect(look.everyone.color).toMatch(/^#[0-9A-F]{6}$/);
      expect(s.setColor(config, { kind: 'person', id: 'g', color: '#000000' })).toBeNull();
    }
    expect(createSettings(path).apply(config).everyone.color).toBe('#ABCDEF');
  });

  it('a failed write leaves the colour unchanged', () => {
    const d = tmp();
    mkdirSync(join(d, 's.json.tmp'));
    const s = createSettings(join(d, 's.json'));
    expect(() => s.setColor(config, { kind: 'person', id: 'g', color: '#000000' })).toThrow();
    expect(s.apply(config).people[0].color).toBe('#3A5BC7');
  });

  it('rejects bad colours and unknown chips; starts clean on a broken file', () => {
    const d = tmp();
    writeFileSync(join(d, 's.json'), '{broken');
    const s = createSettings(join(d, 's.json'));
    expect(s.apply(config).people[0].color).toBe('#3A5BC7');
    expect(s.setColor(config, { kind: 'person', id: 'g', color: 'red' })).toMatch('colour');
    expect(s.setColor(config, { kind: 'person', id: 'zz', color: '#000000' })).toBe('unknown chip');
    expect(s.setColor(config, { kind: 'host', id: 'zz', color: '#000000' })).toBe('unknown chip');
    expect(s.setColor(config, { kind: 'other', color: '#000000' })).toBe('unknown chip');
    expect(s.setColor(config, {})).toMatch('colour');
    const mem = createSettings(null);
    expect(mem.setColor(config, { kind: 'everyone', color: '#000000' })).toBeNull();
    const partial = join(d, 'p.json');
    writeFileSync(partial, '{}');
    expect(createSettings(partial).apply(config).everyone.color).toBe('#5E5A53');
  });
});

describe('hosts', () => {
  it('parsers', () => {
    const a = cpuTimes('cpu  100 0 100 800 0 0 0 0 0 0');
    const b = cpuTimes('cpu  150 0 150 850 0 0 0 0 0 0');
    expect(cpuPercent(a, b)).toBe(67);
    expect(cpuPercent(null, b)).toBeNull();
    expect(cpuPercent(b, a)).toBeNull();
    expect(cpuTimes('cpu 1 2')).toBeNull();
    expect(cpuTimes(undefined)).toBeNull();
    expect(cpuTimes('cpu 1 2 x 4')).toBeNull();
    expect(cpuTimes('cpu 1 2 3 4').idle).toBe(4);
    expect(memPercent('MemTotal: 1000 kB\nMemAvailable: 250 kB')).toBe(75);
    expect(memPercent('nothing')).toBeNull();
    expect(dfPercent('/dev/x 100 71 29  71% /share')).toBe(71);
    expect(dfPercent(undefined)).toBeNull();
    expect(firstNumber('46 C/114 F')).toBe(46);
    expect(firstNumber('n/a')).toBeNull();
    expect(firstNumber(undefined)).toBeNull();
    expect(formatUptime(3 * 86400)).toBe('up 3 d');
    expect(formatUptime(5 * 3600)).toBe('up 5 h');
    expect(formatUptime(30)).toBe('up 1 min');
    expect(formatUptime(NaN)).toBe('');
    expect(sections('junk\n#a x\n1\n#b\n2\n')).toEqual({ a: 'x\n1\n', b: '2\n\n' });
    expect(stat3('CPU', null)).toEqual({ label: 'CPU', value: '–', pct: null, warn: false });
    expect(stat3('Temp', 81, '°')).toEqual({ label: 'Temp', value: '81°', pct: 81, warn: true });
  });

  function fakeRoots() {
    const d = tmp();
    mkdirSync(join(d, 'proc'));
    writeFileSync(join(d, 'proc', 'stat'), 'cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 1 1 1 1\n');
    writeFileSync(join(d, 'proc', 'meminfo'), 'MemTotal: 1000 kB\nMemAvailable: 400 kB\n');
    writeFileSync(join(d, 'proc', 'uptime'), '200000.5 1000.0\n');
    mkdirSync(join(d, 'sys', 'hwmon', 'hwmon0'), { recursive: true });
    writeFileSync(join(d, 'sys', 'hwmon', 'hwmon0', 'temp1_input'), '52000\n');
    writeFileSync(join(d, 'sys', 'hwmon', 'hwmon0', 'temp2_input'), '999000\n'); // nonsense sensor ignored
    writeFileSync(join(d, 'sys', 'hwmon', 'hwmon0', 'name'), 'coretemp\n');
    mkdirSync(join(d, 'fs'));
    mkdirSync(join(d, 'data', 'hosts'), { recursive: true });
    return d;
  }

  it('local host: CPU after two samples, RAM, temp, uptime; disk when configured', async () => {
    const d = fakeRoots();
    const load = createHosts({
      hosts: [{ id: 'srv', name: 'srv', kind: 'Ubuntu', color: '#3A5BC7', source: 'local', disk: null }, { id: 'srv2', name: 'srv2', kind: '', color: '#000000', source: 'local', disk: '/' }],
      procRoot: join(d, 'proc'), sysRoot: join(d, 'sys'), hostfs: join(d, 'fs'), dataDir: join(d, 'data')
    });
    let [h, h2] = await load();
    expect(h).toMatchObject({ kind: 'Ubuntu · up 2 d', online: true });
    expect(h.stats.map((s) => s.value)).toEqual(['–', '60%', '52°']);
    expect(h2.stats[1].label).toBe('Disk');
    expect(h2.stats[1].pct).toBeGreaterThanOrEqual(0);
    writeFileSync(join(d, 'proc', 'stat'), 'cpu  150 0 150 850 0 0 0 0 0 0\n');
    [h] = await load();
    expect(h.stats[0].value).toBe('67%');
  });

  it('local host: unreadable disk shows a dash; missing proc means offline', async () => {
    const d = fakeRoots();
    const [h] = await createHosts({ hosts: [{ id: 'a', name: 'a', kind: 'K', color: '#000000', source: 'local', disk: '/missing' }], procRoot: join(d, 'proc'), sysRoot: join(d, 'sys'), hostfs: join(d, 'nofs') })();
    expect(h.stats[1]).toMatchObject({ label: 'Disk', value: '–' });
    const [off] = await createHosts({ hosts: [{ id: 'b', name: 'b', kind: 'K', color: '#000000', source: 'local' }], procRoot: join(d, 'nope') })();
    expect(off).toMatchObject({ online: false, kind: 'K · no data', stats: [] });
  });

  it('file host: parses the stats blob, stale or missing file is offline', async () => {
    const d = fakeRoots();
    const file = join(d, 'data', 'hosts', 'nas.txt');
    writeFileSync(file, '#stat1\ncpu  100 0 100 800 0 0 0\n#stat2\ncpu  110 0 110 880 0 0 0\n#meminfo\nMemTotal: 2000 kB\nMemAvailable: 1000 kB\n#uptime\n12482168.22 1\n#df\n/dev/mapper/cachedev1 3748615048 2671185544 1076888832  86% /share\n#temp\n46 C/114 F\n');
    const host = { id: 'nas', name: 'nas', kind: 'QNAP', color: '#13867A', source: 'file', disk: '/share' };
    let [h] = await createHosts({ hosts: [host], dataDir: join(d, 'data') })();
    expect(h.kind).toBe('QNAP · up 144 d');
    expect(h.stats).toEqual([
      { label: 'CPU', value: '20%', pct: 20, warn: false },
      { label: 'Disk', value: '86%', pct: 86, warn: true },
      { label: 'Temp', value: '46°', pct: 46, warn: false }
    ]);
    const old = (Date.now() - 10 * 60_000) / 1000;
    utimesSync(file, old, old);
    [h] = await createHosts({ hosts: [host], dataDir: join(d, 'data') })();
    expect(h.online).toBe(false);
    [h] = await createHosts({ hosts: [{ ...host, id: 'other' }], dataDir: join(d, 'data') })();
    expect(h.online).toBe(false);
    writeFileSync(file, '#temp\nn/a\n');
    [h] = await createHosts({ hosts: [{ ...host, disk: null }], dataDir: join(d, 'data') })();
    expect(h.stats.map((s) => s.value)).toEqual(['–', '–', '–']);
  });

  it('readTemp falls back to thermal zones and returns null with no sensors', async () => {
    const d = tmp();
    mkdirSync(join(d, 'thermal', 'thermal_zone0'), { recursive: true });
    writeFileSync(join(d, 'thermal', 'thermal_zone0', 'temp'), '48000');
    mkdirSync(join(d, 'thermal', 'cooling_device0'));
    writeFileSync(join(d, 'thermal', 'notadir'), 'x');
    expect(await readTemp(d)).toBe(48);
    expect(await readTemp(join(d, 'none'))).toBeNull();
    const e = tmp();
    mkdirSync(join(e, 'hwmon', 'hwmon0', 'temp1_input'), { recursive: true }); // unreadable as a file
    expect(await readTemp(e)).toBeNull();
  });
});
