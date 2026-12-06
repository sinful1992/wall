// Task 231: the Jellyfin page — who is playing what where, how it plays (direct or transcoded and
// why), plus things worth knowing: today's plays, recently added, library size, running scans.
// The API key stays on this server: the tablet gets plain data and posters through /api/jellyfin/image.
import { createHash } from 'node:crypto';
import { dateKey } from './time.js';

const HEX32 = /^[0-9a-f]{32}$/;
const TICKS = 10_000_000; // Jellyfin ticks per second
export const MAX_STREAMS = 12;
export const MAX_IDLE = 8;
export const MAX_RECENT = 8;
export const MAX_PLAYS = 8;
export const SLOW_EVERY_MS = 5 * 60_000;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const hex = (v) => (typeof v === 'string' && HEX32.test(v) ? v : null);

const AUDIO_CODECS = { truehd: 'TrueHD', eac3: 'DD+', ac3: 'DD', dts: 'DTS', aac: 'AAC', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', alac: 'ALAC', pcm_s16le: 'PCM', pcm_s24le: 'PCM' };
const VIDEO_CODECS = { hevc: 'HEVC', h264: 'H.264', av1: 'AV1', vp9: 'VP9', mpeg2video: 'MPEG-2', vc1: 'VC-1' };
const RANGES = { HDR10: 'HDR10', HDR10Plus: 'HDR10+', DOVI: 'Dolby Vision', DOVIWithHDR10: 'Dolby Vision', DOVIWithHLG: 'Dolby Vision', DOVIWithSDR: 'Dolby Vision', DOVIWithHDR10Plus: 'Dolby Vision', DOVIWithEL: 'Dolby Vision', DOVIWithELHDR10Plus: 'Dolby Vision', DOVIInvalid: 'Dolby Vision', HLG: 'HLG' };
const REASONS = {
  ContainerNotSupported: 'file type not supported',
  VideoCodecNotSupported: 'video format not supported',
  AudioCodecNotSupported: 'audio format not supported',
  SubtitleCodecNotSupported: 'subtitles burned in',
  AudioChannelsNotSupported: 'too many audio channels',
  VideoRangeTypeNotSupported: 'HDR not supported',
  ContainerBitrateExceedsLimit: 'bitrate over the limit',
  VideoBitrateNotSupported: 'video bitrate too high',
  AudioBitrateNotSupported: 'audio bitrate too high',
  VideoResolutionNotSupported: 'resolution too high',
  VideoLevelNotSupported: 'video level not supported',
  VideoProfileNotSupported: 'video profile not supported',
  AudioSampleRateNotSupported: 'audio sample rate not supported',
  DirectPlayError: 'direct play failed'
};

/** "VideoFramerateNotSupported" → "video framerate not supported" for reasons not in the table. */
export function reasonText(r) {
  if (typeof r !== 'string' || !/^[A-Za-z]{1,60}$/.test(r)) return null;
  return REASONS[r] ?? r.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export function resolution(w, h) {
  const height = num(h) ?? 0;
  const width = num(w) ?? 0;
  if (width >= 3200 || height >= 2000) return '4K';
  if (width >= 1800 || height >= 1000) return '1080p';
  if (width >= 1200 || height >= 700) return '720p';
  return height || width ? 'SD' : null;
}

export function videoLabel(s) {
  if (!s) return null;
  const parts = [resolution(s.Width, s.Height), RANGES[s.VideoRangeType] ?? null, VIDEO_CODECS[String(s.Codec ?? '').toLowerCase()] ?? str(s.Codec, 12)?.toUpperCase() ?? null];
  const out = parts.filter(Boolean).join(' · ');
  return out || null;
}

const codecName = (table, c) => table[String(c ?? '').toLowerCase()] ?? str(c, 12)?.toUpperCase() ?? null;

export function channelsLabel(n) {
  const c = num(n);
  if (c == null) return null;
  return { 1: 'Mono', 2: 'Stereo', 6: '5.1', 7: '6.1', 8: '7.1' }[c] ?? `${c} ch`;
}

export function audioLabel(s) {
  if (!s) return null;
  const codec = AUDIO_CODECS[String(s.Codec ?? '').toLowerCase()] ?? str(s.Codec, 12)?.toUpperCase() ?? null;
  const out = [codec, channelsLabel(s.Channels)].filter(Boolean).join(' ');
  return out || null;
}

/** Title, subtitle and the poster id for one Jellyfin item (episode → its series' poster, track → its album's). */
export function describeItem(item) {
  const it = item && typeof item === 'object' ? item : {};
  const type = str(it?.Type, 40) ?? 'Item';
  const name = str(it?.Name) ?? 'Unknown';
  if (type === 'Episode') {
    const s = num(it.ParentIndexNumber);
    const e = num(it.IndexNumber);
    const code = s != null && e != null ? `S${s}·E${e}` : e != null ? `E${e}` : null;
    return { type, kind: 'video', title: str(it.SeriesName) ?? name, subtitle: [code, name].filter(Boolean).join(' · '), poster: hex(it.SeriesId) ?? hex(it.Id) };
  }
  if (type === 'Audio') {
    const artist = str(it.AlbumArtist) ?? (Array.isArray(it.Artists) ? str(it.Artists[0]) : null);
    const poster = it.AlbumPrimaryImageTag ? hex(it.AlbumId) : null;
    return { type, kind: 'audio', title: name, subtitle: [artist, str(it.Album)].filter(Boolean).join(' · ') || null, poster: poster ?? (it.ImageTags?.Primary ? hex(it.Id) : null) };
  }
  if (type === 'MusicAlbum') {
    const artist = str(it.AlbumArtist) ?? (Array.isArray(it.Artists) ? str(it.Artists[0]) : null);
    return { type, kind: 'audio', title: name, subtitle: artist, poster: it.ImageTags?.Primary ? hex(it.Id) : null };
  }
  if (type === 'Series') {
    const n = num(it.ChildCount);
    return { type, kind: 'video', title: name, subtitle: n ? `${n} new` : null, poster: hex(it.Id) };
  }
  const year = num(it.ProductionYear);
  return { type, kind: it.MediaType === 'Audio' ? 'audio' : 'video', title: name, subtitle: year ? String(year) : null, poster: hex(it.Id) };
}

const shortId = (v) => createHash('sha256').update(String(v)).digest('hex').slice(0, 12);

/** One session that is playing something, as the tablet shows it. Device ids and IP addresses are dropped. */
export function cleanStream(s) {
  const it = s?.NowPlayingItem;
  if (!it || typeof it !== 'object') return null;
  const d = describeItem(it);
  const ps = s.PlayState ?? {};
  const streams = Array.isArray(it.MediaStreams) ? it.MediaStreams : [];
  const video = streams.find((m) => m?.Type === 'Video');
  const audio = (num(ps.AudioStreamIndex) != null ? streams.find((m) => m?.Type === 'Audio' && m.Index === ps.AudioStreamIndex) : null) ?? streams.find((m) => m?.Type === 'Audio' && m.IsDefault) ?? streams.find((m) => m?.Type === 'Audio');
  const subIdx = num(ps.SubtitleStreamIndex);
  const sub = subIdx != null && subIdx >= 0 ? streams.find((m) => m?.Type === 'Subtitle' && m.Index === subIdx) : null;
  const ti = s.TranscodingInfo && typeof s.TranscodingInfo === 'object' ? s.TranscodingInfo : null;
  const pm = ps.PlayMethod;
  let method = pm === 'Transcode' ? 'transcode' : pm === 'DirectStream' ? 'remux' : pm === 'DirectPlay' ? 'direct' : null;
  // DirectStream that copies both video and audio is a remux; Jellyfin also reports a transcode that copies video as Transcode
  const reasons = ti && Array.isArray(ti.TranscodeReasons) ? [...new Set(ti.TranscodeReasons.map(reasonText).filter(Boolean))].slice(0, 4) : [];
  let transcode = null;
  if (method === 'transcode' || method === 'remux') {
    transcode = ti
      ? {
          videoDirect: ti.IsVideoDirect === true,
          audioDirect: ti.IsAudioDirect === true,
          to: [codecName(VIDEO_CODECS, ti.VideoCodec), codecName(AUDIO_CODECS, ti.AudioCodec)].filter(Boolean).join(' + ') || null,
          hw: str(ti.HardwareAccelerationType, 20) && ti.HardwareAccelerationType !== 'none' ? ti.HardwareAccelerationType : null,
          fps: num(ti.Framerate) != null ? Math.round(ti.Framerate) : null,
          mbps: num(ti.Bitrate) != null ? Math.round(ti.Bitrate / 100_000) / 10 : null
        }
      : null;
    if (method === 'transcode' && transcode?.videoDirect && !transcode.audioDirect && video) method = 'audio';
  }
  const runtimeS = num(it.RunTimeTicks) != null && it.RunTimeTicks > 0 ? Math.round(it.RunTimeTicks / TICKS) : null;
  const pos = num(ps.PositionTicks);
  const positionS = pos != null && pos >= 0 ? Math.round(pos / TICKS) : null;
  return {
    id: shortId(s.Id ?? `${s.DeviceName}|${it.Id}`),
    user: str(s.UserName, 60) ?? 'Someone',
    device: str(s.DeviceName, 60) ?? 'Unknown device',
    client: str(s.Client, 60),
    ...d,
    year: num(it.ProductionYear),
    positionS: runtimeS != null && positionS != null ? Math.min(positionS, runtimeS) : positionS,
    runtimeS,
    paused: ps.IsPaused === true,
    method,
    reasons,
    transcode,
    video: d.kind === 'video' ? videoLabel(video) : null,
    audio: audioLabel(audio),
    subtitles: sub ? str(sub.DisplayTitle, 60) ?? str(sub.Language, 20) : null,
    mbps: num(video?.BitRate) != null ? Math.round(video.BitRate / 100_000) / 10 : null,
    lastActivity: str(s.LastPlaybackCheckIn, 40) ?? str(s.LastActivityDate, 40)
  };
}

const ORDER = { transcode: 0, audio: 1, remux: 2, direct: 3 };

/** Playing sessions, playing before paused, then by device; plus the devices connected but idle. */
export function cleanSessions(list, now = Date.now(), idleWithinS = 300) {
  const arr = Array.isArray(list) ? list : [];
  const all = arr.map(cleanStream).filter(Boolean);
  all.sort((a, b) => Number(a.paused) - Number(b.paused) || a.device.localeCompare(b.device));
  const playingDevices = new Set(all.map((s) => s.device));
  const idle = [];
  for (const s of arr) {
    if (!s || s.NowPlayingItem) continue;
    const device = str(s.DeviceName, 60);
    const last = Date.parse(s.LastActivityDate ?? '');
    if (!device || playingDevices.has(device) || idle.some((x) => x.device === device)) continue;
    if (!Number.isFinite(last) || now - last > idleWithinS * 1000) continue;
    idle.push({ device, user: str(s.UserName, 60), client: str(s.Client, 60) });
  }
  return {
    streams: all.slice(0, MAX_STREAMS),
    more: Math.max(0, all.length - MAX_STREAMS),
    playing: all.filter((s) => !s.paused).length,
    transcoding: all.filter((s) => s.method === 'transcode' || s.method === 'audio').length,
    idle: idle.slice(0, MAX_IDLE)
  };
}

export function cleanCounts(c) {
  if (!c || typeof c !== 'object') return null;
  const n = (k) => num(c[k]) ?? 0;
  return { movies: n('MovieCount'), series: n('SeriesCount'), episodes: n('EpisodeCount'), albums: n('AlbumCount'), songs: n('SongCount') };
}

export function cleanLatest(list) {
  if (!Array.isArray(list)) return null;
  return list
    .filter((it) => it && typeof it === 'object' && str(it.Name))
    .slice(0, MAX_RECENT)
    .map((it) => {
      const d = describeItem(it);
      const at = str(it.DateCreated, 40);
      // a series is listed for its new episodes, but its DateCreated is when the series first arrived
      const ok = d.type !== 'Series' && at && !Number.isNaN(Date.parse(at));
      return { id: hex(it.Id) ?? shortId(it.Name), ...d, addedAt: ok ? new Date(at).toISOString() : null };
    });
}

/**
 * Today's plays from the activity log ("admin is playing Rocky on Living Room TV"). The log entry
 * has the type, user id, item id and date; the title and device only live in its sentence, so they
 * are cut out of it using the known user name, and anything that does not fit is left out.
 */
export function cleanPlays(entries, { users = new Map(), now = Date.now(), timeZone = 'UTC' } = {}) {
  if (!Array.isArray(entries)) return null;
  const today = dateKey(new Date(now), timeZone);
  const weekAgo = now - 7 * 86_400_000;
  const week = { videos: 0, songs: 0 };
  // today and the week count every play entry the same way; only the list needs a readable sentence
  const todayCount = { videos: 0, songs: 0 };
  const plays = [];
  for (const e of entries) {
    if (!e || (e.Type !== 'VideoPlayback' && e.Type !== 'AudioPlayback')) continue;
    const t = Date.parse(e.Date ?? '');
    if (!Number.isFinite(t) || t > now + 120_000) continue;
    const audio = e.Type === 'AudioPlayback';
    if (t >= weekAgo) week[audio ? 'songs' : 'videos'] += 1;
    if (dateKey(new Date(t), timeZone) !== today) continue;
    todayCount[audio ? 'songs' : 'videos'] += 1;
    const user = users.get(e.UserId) ?? null;
    const name = typeof e.Name === 'string' ? e.Name : '';
    let title = null;
    let device = null;
    const prefix = user ? `${user} is playing ` : null;
    if (prefix && name.startsWith(prefix)) {
      const rest = name.slice(prefix.length);
      const cut = rest.lastIndexOf(' on ');
      if (cut > 0) {
        title = str(rest.slice(0, cut), 120);
        device = str(rest.slice(cut + 4), 60);
      }
    }
    if (!title) continue;
    plays.push({ at: new Date(t).toISOString(), user, title, device, kind: audio ? 'audio' : 'video' });
  }
  plays.sort((a, b) => b.at.localeCompare(a.at));
  const byDevice = new Map();
  for (const p of plays) if (p.device) byDevice.set(p.device, (byDevice.get(p.device) ?? 0) + 1);
  return {
    videos: todayCount.videos,
    songs: todayCount.songs,
    week,
    devices: [...byDevice].map(([device, n]) => ({ device, plays: n })).sort((a, b) => b.plays - a.plays).slice(0, 6),
    recent: plays.slice(0, MAX_PLAYS)
  };
}

export function cleanTasks(list) {
  if (!Array.isArray(list)) return null;
  return list
    .filter((t) => t && t.State === 'Running' && str(t.Name))
    .slice(0, 4)
    .map((t) => ({ name: str(t.Name, 80), percent: num(t.CurrentProgressPercentage) != null ? Math.round(t.CurrentProgressPercentage) : null }));
}

/** The body, read chunk by chunk and dropped as soon as it passes [max] bytes (a missing content-length proves nothing). */
export async function readCapped(res, max) {
  if (!res.body) return null;
  const chunks = [];
  let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) return null; // leaving the loop cancels the stream
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

/** config.yaml `jellyfin:` → { url, apiKey }, or null when the page is off. */
export function normaliseJellyfin(raw, fail, resolveSecret) {
  if (raw == null || raw === false) return null;
  if (typeof raw !== 'object') fail('jellyfin must be a block');
  const url = String(raw.url ?? 'http://localhost:8096').replace(/\/+$/, '');
  // no user:password@ in the url: it would end up in error messages and logs
  if (!/^https?:\/\/[^\s/?#@]+(\/[^\s?#@]*)?$/.test(url)) fail('jellyfin.url must be http(s)://host[:port], without user:password@');
  const apiKey = resolveSecret(raw.apiKey ?? 'env:JELLYFIN_API_KEY');
  if (typeof apiKey !== 'string' || !/^[A-Za-z0-9]{16,128}$/.test(apiKey)) fail('jellyfin.apiKey must be a Jellyfin API key');
  return { url, apiKey };
}

/**
 * Polls Jellyfin. Sessions every tick; library, recently added, today's plays and server info
 * every 5 minutes. Every call has a timeout, and a failed part keeps its last good value.
 */
export function createJellyfin({ jellyfin, fetchImpl = fetch, now = () => Date.now(), timeZone = 'UTC', timeoutMs = 4000 }) {
  const headers = { authorization: `MediaBrowser Token="${jellyfin.apiKey}"`, accept: 'application/json' };
  let sessions = null;
  let up = null;
  let checkedAt = null;
  let slowAt = 0;
  let slow = { server: null, counts: null, recent: null, today: null, tasks: null };
  let users = new Map();
  let adminId = null;
  const imageCache = new Map();

  async function get(path) {
    const res = await fetchImpl(`${jellyfin.url}${path}`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`Jellyfin answered ${res.status}`);
    return res.json();
  }

  async function settle(fn) {
    try {
      return { ok: true, value: await fn() };
    } catch {
      return { ok: false };
    }
  }

  async function refreshSlow(t) {
    const [info, u, counts, tasks] = await Promise.all([settle(() => get('/System/Info')), settle(() => get('/Users')), settle(() => get('/Items/Counts')), settle(() => get('/ScheduledTasks?isHidden=false'))]);
    if (info.ok) slow.server = { name: str(info.value?.ServerName, 60), version: str(info.value?.Version, 20), restartPending: info.value?.HasPendingRestart === true };
    if (u.ok && Array.isArray(u.value)) {
      users = new Map(u.value.filter((x) => hex(x?.Id) && str(x?.Name)).map((x) => [x.Id, str(x.Name, 60)]));
      adminId = hex(u.value.find((x) => x?.Policy?.IsAdministrator && !x?.Policy?.IsDisabled)?.Id) ?? hex(u.value[0]?.Id);
    }
    if (counts.ok) slow.counts = cleanCounts(counts.value) ?? slow.counts;
    if (tasks.ok) slow.tasks = cleanTasks(tasks.value) ?? slow.tasks;
    const since = new Date(t - 7 * 86_400_000).toISOString();
    const [latest, log] = await Promise.all([
      adminId ? settle(() => get(`/Items/Latest?userId=${adminId}&limit=${MAX_RECENT}&fields=DateCreated`)) : { ok: false },
      settle(() => get(`/System/ActivityLog/Entries?hasUserId=true&limit=1000&minDate=${encodeURIComponent(since)}`))
    ]);
    if (latest.ok) slow.recent = cleanLatest(latest.value) ?? slow.recent;
    if (log.ok) slow.today = cleanPlays(log.value?.Items, { users, now: t, timeZone }) ?? slow.today;
    return info.ok || counts.ok;
  }

  async function refresh() {
    const t = now();
    let failed = false;
    if (t >= slowAt) {
      const ok = await refreshSlow(t);
      // retry the slow part next tick when Jellyfin was down, not in 5 minutes
      slowAt = ok ? t + SLOW_EVERY_MS : 0;
    }
    try {
      const list = await get('/Sessions?activeWithinSeconds=900');
      sessions = cleanSessions(list, t);
      up = true;
    } catch {
      up = false;
      failed = true;
    }
    checkedAt = new Date(t).toISOString();
    if (failed) throw new Error('Jellyfin is not answering');
  }

  function snapshot() {
    return {
      up,
      checkedAt,
      server: slow.server,
      // a stale "now playing" list is worse than none: when Jellyfin is down, show nothing playing
      ...(up ? sessions : null) ?? { streams: [], more: 0, playing: 0, transcoding: 0, idle: [] },
      counts: slow.counts,
      recent: slow.recent,
      today: slow.today,
      tasks: up ? slow.tasks : null
    };
  }

  /** Poster ids the page may ask for: only ones in the current snapshot. */
  function posterIds() {
    const ids = new Set();
    for (const s of up ? sessions?.streams ?? [] : []) if (s.poster) ids.add(s.poster);
    for (const r of slow.recent ?? []) if (r.poster) ids.add(r.poster);
    return ids;
  }

  /** A small poster for an id in the snapshot: { type, body } or null. Cached in memory (≤ 40). */
  async function image(id) {
    if (!hex(id) || !posterIds().has(id)) return null;
    if (imageCache.has(id)) return imageCache.get(id);
    const res = await fetchImpl(`${jellyfin.url}/Items/${id}/Images/Primary?maxWidth=240&quality=80`, { headers: { authorization: headers.authorization }, signal: AbortSignal.timeout(timeoutMs) });
    const type = String(res.headers.get('content-type') ?? '');
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type.split(';')[0].trim())) return null;
    const len = Number(res.headers.get('content-length') ?? 0);
    if (len > IMAGE_MAX_BYTES) return null;
    const body = await readCapped(res, IMAGE_MAX_BYTES);
    if (!body?.length) return null;
    const out = { type: type.split(';')[0].trim(), body };
    imageCache.set(id, out);
    while (imageCache.size > 40) imageCache.delete(imageCache.keys().next().value);
    return out;
  }

  return { refresh, snapshot, image, posterIds };
}
