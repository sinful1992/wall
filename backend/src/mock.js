// MOCK=1: the design's sample content, with dates relative to today, so the UI can be
// checked without real calendars or services. Restarts go through the real health code.
import { addDays, dateKey, weekday, zonedTime } from './time.js';
import { deflateSync } from 'node:zlib';

const C = { mum: '#3A5BC7', dad: '#C0641A', ella: '#13867A', sam: '#7F4FC9' };

export const mockConfig = {
  timezone: 'Europe/London',
  location: null,
  pollSeconds: 30,
  labReturnSeconds: 120,
  night: { start: '22:30', end: '06:30', idleMinutes: 0 },
  deviceToken: 'mock-device-token-0000',
  allowNetworks: ['0.0.0.0/0', '::/0'],
  everyone: { name: 'Everyone', color: '#5E5A53', calendars: [] },
  people: [
    { id: 'mum', name: 'Mum', initial: 'M', color: C.mum, calendars: [] },
    { id: 'dad', name: 'Dad', initial: 'D', color: C.dad, calendars: [] },
    { id: 'ella', name: 'Ella', initial: 'E', color: C.ella, calendars: [] },
    { id: 'sam', name: 'Sam', initial: 'S', color: C.sam, calendars: [] }
  ],
  notes: [],
  hosts: [
    { id: 'pve-01', name: 'pve-01', kind: 'Proxmox', color: '#3A5BC7', source: 'file', disk: null },
    { id: 'nas-01', name: 'nas-01', kind: 'TrueNAS', color: '#13867A', source: 'file', disk: '/' },
    { id: 'pi-01', name: 'pi-01', kind: 'Pi 5', color: '#7F4FC9', source: 'file', disk: null }
  ],
  network: {
    dns: [
      { id: 'pihole', name: 'Pi-hole', server: '10.0.0.2:53' },
      { id: 'proxy', name: 'DNS proxy', server: '127.0.0.1:5053' }
    ],
    upstreamName: 'Cloudflare',
    probeDomain: 'example.com',
    neverRestart: []
  },
  jellyfin: { url: 'http://mock-jellyfin', apiKey: 'mockjellyfinkey000000000000000000' },
  groups: ['Media', 'Smart home', 'Network', 'Files', 'Security', 'Monitoring'],
  services: [
    ['jelly', 'Jellyfin', 'Media', 'pve-01', 61],
    ['immich', 'Immich', 'Media', 'pve-01', 2400],
    ['ha', 'Home Assistant', 'Smart home', 'pi-01', 42],
    ['frigate', 'Frigate', 'Smart home', 'pi-01', 120],
    ['pihole', 'Pi-hole', 'Network', 'pi-01', 12],
    ['npm', 'Proxy', 'Network', 'pve-01', 9],
    ['unifi', 'UniFi', 'Network', 'pve-01', 40],
    ['nc', 'Nextcloud', 'Files', 'nas-01', 88],
    ['paper', 'Paperless', 'Files', 'nas-01', 72],
    ['vw', 'Vaultwarden', 'Security', 'pve-01', 35],
    ['graf', 'Grafana', 'Monitoring', 'pve-01', 50],
    ['kuma', 'Uptime Kuma', 'Monitoring', 'pi-01', 15]
  ].map(([id, name, group, host, ms]) => ({
    id,
    name,
    group,
    host,
    container: id,
    restart: id !== 'vw',
    mockMs: ms,
    check: { url: `http://mock.invalid/${id}`, slowMs: 1500, timeoutMs: 5000 }
  }))
};

/** Fake fetch: replies after the service's mock latency; Immich is fast again once restarted. */
export function createMockFetch(services, restarted, delayScale = 1) {
  return async (url) => {
    const id = String(url).split('/').pop();
    const svc = services.find((s) => s.id === id);
    const ms = id === 'immich' && restarted.has('immich') ? 70 : (svc?.mockMs ?? 50);
    await new Promise((r) => setTimeout(r, ms * delayScale));
    return { status: 200, body: null, latencyMs: ms };
  };
}

export function createMockDocker(restarted, restartMs = 3000) {
  return {
    async inspect() {
      return { exists: true, running: true, health: 'healthy', startedAt: null };
    },
    async restart(name) {
      await new Promise((r) => setTimeout(r, restartMs));
      restarted.add(name);
    },
    async logs(name, tail = 50) {
      const t = (s) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000000000Z`;
      const lines = [
        `${t(1)} [${name}] starting`,
        `${t(2)} [${name}] config loaded, API_KEY=mock-secret-value`,
        `${t(3)} [${name}] listening`,
        ...(restarted.has(name) ? [`${t(4)} [${name}] restarted from the dashboard`] : [])
      ];
      return lines.slice(-tail);
    }
  };
}

export function mockHosts() {
  const s = (label, pct, suffix = '%') => ({ label, value: `${pct}${suffix}`, pct, warn: pct > 80 });
  return [
    { id: 'pve-01', name: 'pve-01', kind: 'Proxmox · up 23 d', color: '#3A5BC7', online: true, stats: [s('CPU', 34), s('RAM', 71), s('Temp', 52, '°')] },
    { id: 'nas-01', name: 'nas-01', kind: 'TrueNAS · up 61 d', color: '#13867A', online: true, stats: [s('CPU', 18), s('Disk', 86), s('Temp', 41, '°')] },
    { id: 'pi-01', name: 'pi-01', kind: 'Pi 5 · up 9 d', color: '#7F4FC9', online: true, stats: [s('CPU', 12), s('RAM', 44), s('Temp', 58, '°')] }
  ];
}

export function mockWeather() {
  return { temp: 7, condition: 'Light rain', icon: 'rain', high: 9, low: 4 };
}

export function mockEvents(now = new Date(), tz = mockConfig.timezone) {
  const today = dateKey(now, tz);
  let n = 0;
  const ev = (day, time, mins, title, where, person, notes) => {
    const key = addDays(today, day);
    const start = zonedTime(key, time, tz);
    return {
      ...(notes ? { notes } : {}),
      id: `mock-${n++}`,
      person,
      title,
      where,
      allDay: false,
      start: start.toISOString(),
      end: new Date(start.getTime() + mins * 60_000).toISOString()
    };
  };
  const allDay = (day, title, person, notes) => ({
    ...(notes ? { notes } : {}),
    id: `mock-${n++}`,
    person,
    title,
    where: '',
    allDay: true,
    startDate: addDays(today, day),
    endDate: addDays(today, day + 1)
  });
  return [
    ev(0, '08:15', 30, 'School run', 'Drop-off', 'dad'),
    ev(0, '10:00', 45, 'Dentist', 'Wrenfold Dental', 'mum', 'Bring the new NHS form — it is on the fridge.'),
    ev(0, '15:30', 60, 'Swimming', 'Leisure centre', 'ella', [
      'Stage 4 assessment today.',
      '',
      'Pack:',
      '• swimsuit + goggles',
      '• towel and £1 for the locker',
      '• snack for after',
      '',
      'Pick-up from the side entrance at 16:30.',
      'Timetable: https://example.com/swim'
    ].join('\n')),
    ev(0, '17:00', 90, 'Football training', 'Osier Lane pitches', 'sam'),
    ev(0, '19:30', 150, 'Pizza & film night', 'Home', null),
    ev(1, '09:00', 60, 'Parkrun', '', 'dad'),
    ev(1, '14:00', 180, "Mia's birthday party", '', 'ella'),
    ev(1, '18:00', 180, 'Dinner at Gran’s', '', null),
    ev(2, '11:00', 120, 'Christmas tree shopping', '', null),
    ev(2, '16:00', 30, 'Homework check', '', 'sam'),
    ev(3, '08:15', 30, 'School run', '', 'mum'),
    ev(3, '18:30', 60, 'Yoga', '', 'mum'),
    allDay(4, 'Dad in London', 'dad', 'Train 07:12 from Reading, back on the 19:35.'),
    ev(4, '16:00', 45, 'Piano lesson', '', 'ella'),
    ev(5, '15:30', 90, 'School nativity', '', null),
    ev(5, '19:00', 120, 'Book club', '', 'mum'),
    ev(6, '17:00', 90, 'Football training', '', 'sam')
  ];
}

export function mockNotes(now = new Date(), tz = mockConfig.timezone) {
  const today = dateKey(now, tz);
  return [{ label: 'Bins tonight:', text: 'recycling (blue)', weekday: weekday(today), everyWeeks: 1, anchor: null }];
}

/** MOCK DNS probes: Pi-hole 9 ms, proxy 21 ms, internet reachable. */
export async function mockProbe(server) {
  return server.startsWith('10.') ? { answers: true, upstream: true, ms: 9 } : { answers: true, upstream: true, ms: 21 };
}

/** MOCK net.json + stale-dns.json: two containers stuck on dead DNS until "Restart affected" runs. */
export function mockNetFiles(restarted, now = () => Date.now()) {
  const at = Math.floor(now() / 1000);
  const stuck = ['jellyseerr', 'radarr'].filter((n) => !restarted.has(n)).map((name) => ({ name, dead: ['127.0.0.53'] }));
  return {
    net: {
      at,
      pihole: { queries: 48213, blocked: 10512, percent: 21.8, clients: 9, blocking: true, topBlocked: 'ads.example-tracker.com' },
      vpn: { handshakeAgeS: 74, rx: 1454824804, tx: 779649544 },
      tailscale: [
        { name: 'home-server', os: 'linux', online: true, lastSeen: null, self: true },
        { name: 'laptop', os: 'windows', online: true, lastSeen: null, self: false },
        { name: 'mum-phone', os: 'android', online: true, lastSeen: null, self: false },
        { name: 'nas', os: 'linux', online: true, lastSeen: null, self: false },
        { name: 'tablet-quillon', os: 'android', online: false, lastSeen: new Date(now() - 48 * 3600_000).toISOString(), self: false } // 48 h: still in the past for an e2e browser clock frozen earlier today
      ]
    },
    dns: { at, checked: 34, unreadable: 0, stuck, blind: null }
  };
}

// ---- Task 231: MOCK Jellyfin. Four sessions (direct film, transcoding episode, paused episode, a
// track), one idle phone, today's plays, recently added and a running library scan.
const MJ = {
  admin: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1',
  kids: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2',
  film: 'b0000000000000000000000000000001',
  series: 'b0000000000000000000000000000002',
  ep: 'b0000000000000000000000000000003',
  series2: 'b0000000000000000000000000000004',
  ep2: 'b0000000000000000000000000000005',
  album: 'b0000000000000000000000000000006',
  track: 'b0000000000000000000000000000007',
  new1: 'b0000000000000000000000000000008',
  new2: 'b0000000000000000000000000000009'
};
const T = 10_000_000;

/** A tiny solid-colour PNG (2x3, poster-shaped) so poster loading is real in MOCK mode. */
export function mockPng(id) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const h = parseInt(id.slice(-2), 16);
  const rgb = [40 + ((h * 53) % 160), 60 + ((h * 97) % 140), 90 + ((h * 31) % 120)];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(3, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.from([0, ...rgb, ...rgb]);
  const raw = Buffer.concat([row, row, row]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function mockJellyfinData(now = Date.now()) {
  // playing streams move on with the clock (wrapping every 5 min), the paused one does not
  const moved = (s) => (s + (Math.floor(now / 1000) % 300)) * T;
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const video = (w, h, codec, range, bitrate) => ({ Type: 'Video', Index: 0, Codec: codec, Width: w, Height: h, VideoRangeType: range, BitRate: bitrate });
  const sessions = [
    {
      Id: 'mock-s1', UserName: 'Dad', DeviceName: 'Living Room TV', Client: 'Jellyfin Android TV', LastActivityDate: iso(5000), RemoteEndPoint: '10.0.0.40', DeviceId: 'secret-device-1',
      PlayState: { PositionTicks: moved(3720), IsPaused: false, PlayMethod: 'DirectPlay', AudioStreamIndex: 1, SubtitleStreamIndex: -1 },
      NowPlayingItem: { Id: MJ.film, Type: 'Movie', Name: 'The Long Voyage', ProductionYear: 2024, RunTimeTicks: 8040 * T, ImageTags: { Primary: 'x' }, MediaStreams: [video(3840, 2160, 'hevc', 'DOVIWithHDR10', 61_800_000), { Type: 'Audio', Index: 1, Codec: 'truehd', Channels: 8, IsDefault: true }] }
    },
    {
      Id: 'mock-s2', UserName: 'Ella', DeviceName: 'Bedroom TV', Client: 'Jellyfin Android TV', LastActivityDate: iso(9000),
      PlayState: { PositionTicks: moved(610), IsPaused: false, PlayMethod: 'Transcode', AudioStreamIndex: 1, SubtitleStreamIndex: 2 },
      TranscodingInfo: { IsVideoDirect: false, IsAudioDirect: false, VideoCodec: 'h264', AudioCodec: 'aac', HardwareAccelerationType: 'qsv', Framerate: 94, Bitrate: 12_400_000, TranscodeReasons: ['VideoRangeTypeNotSupported', 'SubtitleCodecNotSupported'] },
      NowPlayingItem: { Id: MJ.ep, Type: 'Episode', Name: 'The Lighthouse', SeriesName: 'Harbour Lights', SeriesId: MJ.series, ParentIndexNumber: 2, IndexNumber: 4, RunTimeTicks: 2580 * T, MediaStreams: [video(3840, 2160, 'hevc', 'HDR10', 24_000_000), { Type: 'Audio', Index: 1, Codec: 'eac3', Channels: 6 }, { Type: 'Subtitle', Index: 2, DisplayTitle: 'English - PGSSUB', Language: 'eng' }] }
    },
    {
      Id: 'mock-s3', UserName: 'Sam', DeviceName: 'Kitchen tablet', Client: 'Jellyfin Web', LastActivityDate: iso(60_000),
      PlayState: { PositionTicks: 300 * T, IsPaused: true, PlayMethod: 'DirectPlay', AudioStreamIndex: 1 },
      NowPlayingItem: { Id: MJ.ep2, Type: 'Episode', Name: 'Pancakes', SeriesName: 'Little Bears', SeriesId: MJ.series2, ParentIndexNumber: 1, IndexNumber: 7, RunTimeTicks: 420 * T, MediaStreams: [video(1920, 1080, 'h264', 'SDR', 6_000_000), { Type: 'Audio', Index: 1, Codec: 'aac', Channels: 2 }] }
    },
    {
      Id: 'mock-s4', UserName: 'Mum', DeviceName: 'Kitchen speaker', Client: 'Finamp', LastActivityDate: iso(3000),
      PlayState: { PositionTicks: 95 * T, IsPaused: false, PlayMethod: 'DirectPlay', AudioStreamIndex: 0 },
      NowPlayingItem: { Id: MJ.track, Type: 'Audio', MediaType: 'Audio', Name: 'Fly Me to the Moon', AlbumArtist: 'Frank Sinatra', Album: 'It Might as Well Be Swing', AlbumId: MJ.album, AlbumPrimaryImageTag: 'y', RunTimeTicks: 148 * T, MediaStreams: [{ Type: 'Audio', Index: 0, Codec: 'flac', Channels: 2 }] }
    },
    { Id: 'mock-s5', UserName: 'Mum', DeviceName: "Mum's phone", Client: 'Jellyfin Mobile', LastActivityDate: iso(40_000) }
  ];
  const users = [
    { Id: MJ.admin, Name: 'Dad', Policy: { IsAdministrator: true, IsDisabled: false } },
    { Id: MJ.kids, Name: 'Ella', Policy: { IsAdministrator: false, IsDisabled: false } }
  ];
  const log = [
    [20 * 60_000, 'VideoPlayback', MJ.admin, 'Dad is playing The Long Voyage on Living Room TV'],
    [55 * 60_000, 'VideoPlayback', MJ.kids, 'Ella is playing Harbour Lights - The Lighthouse on Bedroom TV'],
    [95 * 60_000, 'VideoPlayback', MJ.kids, 'Ella is playing Harbour Lights - Low Tide on Bedroom TV'],
    [140 * 60_000, 'AudioPlayback', MJ.admin, 'Dad is playing Frank Sinatra - Fly Me to the Moon on Kitchen speaker'],
    [3 * 86_400_000, 'VideoPlayback', MJ.admin, 'Dad is playing Old Film on Living Room TV']
  ].map(([ago, Type, UserId, Name], i) => ({ Id: i, Type, UserId, Name, Date: iso(ago) }));
  const latest = [
    { Id: MJ.new1, Type: 'Movie', Name: 'Northern Skies', ProductionYear: 2025, DateCreated: iso(6 * 3600_000), ImageTags: { Primary: 'p' } },
    { Id: MJ.series, Type: 'Series', Name: 'Harbour Lights', ChildCount: 3, DateCreated: iso(26 * 3600_000), ImageTags: { Primary: 'p' } },
    { Id: MJ.new2, Type: 'MusicAlbum', Name: 'Winter Songs', AlbumArtist: 'The Choir', DateCreated: iso(50 * 3600_000), ImageTags: { Primary: 'p' } }
  ];
  return {
    '/Sessions': sessions,
    '/Users': users,
    '/System/Info': { ServerName: 'mock-jellyfin', Version: '10.11.0', HasPendingRestart: false },
    '/Items/Counts': { MovieCount: 178, SeriesCount: 41, EpisodeCount: 4336, AlbumCount: 233, SongCount: 2721 },
    '/ScheduledTasks': [{ Name: 'Scan Media Library', State: 'Running', CurrentProgressPercentage: 42.4 }, { Name: 'Clean Cache', State: 'Idle' }],
    '/Items/Latest': latest,
    '/System/ActivityLog/Entries': { Items: log }
  };
}

/** fetch() stand-in for the MOCK Jellyfin server: JSON for the API paths, PNG posters for images. */
export function createMockJellyfinFetch(now = () => Date.now()) {
  return async (url) => {
    const u = new URL(url);
    const img = u.pathname.match(/^\/Items\/([0-9a-f]{32})\/Images\/Primary$/);
    if (img) {
      const body = mockPng(img[1]);
      return new Response(body, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(body.length) } });
    }
    const data = mockJellyfinData(now())[u.pathname];
    if (data === undefined) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
