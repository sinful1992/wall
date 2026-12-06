// Pure helpers for the screens: no DOM, so they are unit-tested directly.

export const INK = {
  healthy: '#1E9E6A',
  healthyText: '#1A7A52',
  warning: '#D98A0B',
  warningText: '#8A5A0B',
  restarting: '#3A5BC7',
  restartingText: '#2A46A0',
  secondary: '#5E5A53'
};

export const DAY_MS = 86_400_000;

function parts(date, timeZone) {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'long'
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
}

export function dayKey(date, timeZone) {
  const p = parts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(key, n) {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function clock(date, timeZone) {
  const p = parts(date, timeZone);
  return `${p.hour}:${p.minute}`;
}

export function minutesOfDay(date, timeZone) {
  const p = parts(date, timeZone);
  return Number(p.hour) * 60 + Number(p.minute);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** { weekday: 'Friday', short: 'Fri', date: '4 December', shortDate: '4 Dec' } for a YYYY-MM-DD key. */
export function dayLabel(key) {
  const d = new Date(`${key}T00:00:00Z`);
  const weekday = DAYS[d.getUTCDay()];
  const month = MONTHS[d.getUTCMonth()];
  return { weekday, short: weekday.slice(0, 3), date: `${d.getUTCDate()} ${month}`, shortDate: `${d.getUTCDate()} ${month.slice(0, 3)}` };
}

export function hhmmToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Inside the night window? Handles windows that cross midnight (22:30–06:30). */
export function inNightWindow(date, timeZone, night) {
  const now = minutesOfDay(date, timeZone);
  const start = hhmmToMinutes(night.start);
  const end = hhmmToMinutes(night.end);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

/** Night shows during the window (unless woken recently) or after idleMinutes without a touch. */
export function isNight({ now, timeZone, night, lastTouch, wokeAt, wakeMs = 2 * 60_000 }) {
  const t = now.getTime();
  const awake = wokeAt != null && t - wokeAt < wakeMs && t - lastTouch < wakeMs;
  if (inNightWindow(now, timeZone, night)) return !awake;
  return night.idleMinutes > 0 && t - lastTouch >= night.idleMinutes * 60_000;
}

/** Events on a given local day; person filter keeps that person's and everyone's events. */
export function eventsOn(events, key, timeZone, person = 'all') {
  const dayStart = key;
  return events.filter((e) => {
    if (person !== 'all' && e.person !== person && e.person !== null) return false;
    if (e.allDay) return e.startDate <= dayStart && dayStart < e.endDate;
    const s = dayKey(new Date(e.start), timeZone);
    const endInstant = new Date(Math.max(Date.parse(e.end) - 1, Date.parse(e.start)));
    const en = dayKey(endInstant, timeZone);
    return s <= dayStart && dayStart <= en;
  });
}

export function timeLabel(e, key, timeZone) {
  if (e.allDay) return 'All day';
  const s = new Date(e.start);
  return dayKey(s, timeZone) === key ? clock(s, timeZone) : 'All day';
}

export function personOf(config, id) {
  return config.people.find((p) => p.id === id) ?? { id: null, name: config.everyone.name, initial: 'All', color: config.everyone.color };
}

/** Light tint of a person colour for the Today rows (mixes with white). */
export function tint(hex, amount = 0.9) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1).toUpperCase()}`;
}

/**
 * Keep a list within `max` rows: when it overflows, drop finished events from the top first,
 * then cut and report how many upcoming ones are hidden ("+N more").
 * `weight` lets a taller row (an event with a notes line) count as more than one row.
 */
export function fitList(items, max, isPast = () => false, weight = () => 1) {
  const total = (list) => list.reduce((sum, x) => sum + weight(x), 0);
  if (total(items) <= max) return { shown: items, more: 0 };
  const list = items.slice();
  while (total(list) > max && list.length && isPast(list[0])) list.shift();
  if (total(list) <= max) return { shown: list, more: 0 };
  const shown = [];
  let used = 0;
  for (const x of list) {
    if (used + weight(x) > max - 1) break; // one row is kept for "+N more"
    shown.push(x);
    used += weight(x);
  }
  return { shown, more: list.length - shown.length };
}

/** Today rows: 62 px plain, 82 px with a notes line, 14 px apart (measured at 1280x800). */
export const ROW_PX = 62 + 14;
/** A Today row with a notes line is this many plain rows tall ((82 + 14) / 76, rounded up). */
export const NOTED_ROW = 1.3;

/**
 * How many plain Today rows fit a card `cardPx` tall (0 = not measured yet: the old fixed 6, or 5 under
 * a day note). Card padding 2×24, heading 29 + 14 gap, day note 50 + 14 gap.
 */
export function todayRows(cardPx, hasNote) {
  if (!cardPx) return hasNote ? 5 : 6;
  return Math.max(1, (cardPx - 48 - 43 - (hasNote ? 64 : 0) + 14) / ROW_PX);
}

/** The first line of an event's notes that has text, for the one-line preview ('' when none). */
export function noteLine(notes) {
  if (typeof notes !== 'string') return '';
  return notes.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
}

/**
 * When an event happens, for the event sheet: "Monday 8 December · 09:00–10:30", "Tuesday 9 December · All day",
 * "Thu 10 Dec – Sat 12 Dec · All day", or for timed events over midnight "Fri 12 Dec 22:00 – Sat 13 Dec 01:00".
 */
export function eventWhen(e, timeZone) {
  const day = (key) => {
    const l = dayLabel(key);
    return `${l.short} ${l.shortDate}`;
  };
  const fullDay = (key) => {
    const l = dayLabel(key);
    return `${l.weekday} ${l.date}`;
  };
  if (e.allDay) {
    const last = addDays(e.endDate, -1);
    return last > e.startDate ? `${day(e.startDate)} – ${day(last)} · All day` : `${fullDay(e.startDate)} · All day`;
  }
  const s = new Date(e.start);
  const en = new Date(e.end ?? e.start);
  const sk = dayKey(s, timeZone);
  const ek = dayKey(new Date(Math.max(en.getTime() - 1, s.getTime())), timeZone);
  if (sk !== ek) return `${day(sk)} ${clock(s, timeZone)} – ${day(ek)} ${clock(en, timeZone)}`;
  return en.getTime() > s.getTime() ? `${fullDay(sk)} · ${clock(s, timeZone)}–${clock(en, timeZone)}` : `${fullDay(sk)} · ${clock(s, timeZone)}`;
}

export function formatMs(ms) {
  if (ms == null) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

export function isIssue(s) {
  return s.status !== 'up';
}

export function serviceMeta(s) {
  if (s.status === 'restarting') return { text: 'Restarting…', ink: INK.restartingText, dot: INK.restarting };
  if (s.status === 'down') return { text: s.detail || 'Down', ink: INK.warningText, dot: INK.warning };
  if (s.status === 'slow') return { text: formatMs(s.ms) || s.detail, ink: INK.warningText, dot: INK.warning };
  return { text: formatMs(s.ms), ink: INK.secondary, dot: INK.healthy };
}

export function labSummary(services) {
  const healthy = services.filter((s) => s.status === 'up').length;
  const issues = services.length - healthy;
  return {
    healthy,
    total: services.length,
    issues,
    pill: issues === 0 ? 'All up' : `${issues} warning${issues === 1 ? '' : 's'}`,
    dot: issues === 0 ? INK.healthy : INK.warning
  };
}

export function groupStatus(items) {
  const slow = items.filter((s) => s.status === 'slow').length;
  const down = items.filter((s) => s.status === 'down').length;
  const restarting = items.filter((s) => s.status === 'restarting').length;
  const bits = [down && `${down} down`, slow && `${slow} slow`, restarting && `${restarting} restarting`].filter(Boolean);
  if (!bits.length) return { text: 'All good', ink: INK.healthyText };
  return { text: bits.join(' · '), ink: down || slow ? INK.warningText : INK.restartingText };
}

/** Service groups in config order, filtered by host; empty groups disappear. */
export function groupsView(services, groups, host = 'all') {
  const pick = services.filter((s) => host === 'all' || s.host === host);
  const names = [...groups, ...new Set(pick.map((s) => s.group).filter((g) => !groups.includes(g)))];
  return names
    .map((name) => {
      const items = pick.filter((s) => s.group === name);
      return { name, items, status: groupStatus(items) };
    })
    .filter((g) => g.items.length);
}

export function issueTitle(s) {
  if (s.status === 'restarting') return `${s.name} is restarting`;
  if (s.status === 'slow') return s.detail === 'Starting' ? `${s.name} is starting` : `${s.name} is slow`;
  return `${s.name} is down`;
}

export function issueDetail(s, timeZone) {
  const what = s.status === 'slow' && s.ms != null ? `Responding in ${formatMs(s.ms)}` : s.detail;
  const since = s.since ? `since ${clock(new Date(s.since), timeZone)}` : '';
  return [what, since].filter(Boolean).join(' · ');
}

export function agoText(iso, now) {
  if (!iso) return 'Not checked yet';
  const s = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 1000));
  if (s < 60) return `Checked ${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `Checked ${m} min ago` : `Checked ${Math.round(m / 60)} h ago`;
}

/** Swipe decision: change page when dragged past 20% of the width or flicked fast. */
export function swipeTarget(page, dx, width, ms, pages = 2) {
  const flick = Math.abs(dx) > 40 && Math.abs(dx) / Math.max(ms, 1) > 0.5;
  if (Math.abs(dx) < width * 0.2 && !flick) return page;
  return Math.min(pages - 1, Math.max(0, page + (dx < 0 ? 1 : -1)));
}

/** Read ?token= once, keep it on the tablet, and remove it from the address bar. */
export function takeToken(location, storage, history) {
  const url = new URL(location.href);
  const fromUrl = url.searchParams.get('token');
  if (fromUrl) {
    try {
      storage.setItem('wd-token', fromUrl);
    } catch {
      /* private mode: token lives for this page load only */
    }
    url.searchParams.delete('token');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    return fromUrl;
  }
  try {
    return storage.getItem('wd-token');
  } catch {
    return null;
  }
}

/** Fetch state; on failure fall back to the last good copy so the wall never goes blank. */
export async function loadState(fetchImpl, storage) {
  try {
    const res = await fetchImpl('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const state = await res.json();
    try {
      storage.setItem('wd-state', JSON.stringify(state));
    } catch {
      /* storage full or blocked */
    }
    return { state, stale: false };
  } catch {
    let cached = null;
    try {
      cached = JSON.parse(storage.getItem('wd-state'));
    } catch {
      cached = null;
    }
    return { state: cached, stale: true };
  }
}

export async function requestRestart(fetchImpl, id, token) {
  let res;
  try {
    res = await fetchImpl(`/api/restart/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'x-device-token': token ?? '' } });
  } catch {
    return { ok: false, status: 0, error: 'the home server is not reachable' };
  }
  if (res.ok) return { ok: true };
  let error = `HTTP ${res.status}`;
  try {
    error = (await res.json()).error ?? error;
  } catch {
    /* not JSON */
  }
  return { ok: false, status: res.status, error };
}

const STAT_WORDS = { Disk: 'disk nearly full', Temp: 'running hot', CPU: 'CPU busy', RAM: 'memory nearly full' };

const FEEDS = { calendar: 'Calendar feed not updating', weather: 'Weather not updating', hosts: 'Host stats not updating', health: 'Health checks failing', network: 'Network checks failing' };

/** Non-service warnings: hosts over 80% / offline, and data feeds that stopped updating. */
export function otherWarnings(data) {
  const out = [];
  for (const h of data.lab.hosts ?? []) {
    if (!h.online) out.push({ id: `host-${h.id}`, title: `${h.name} not reporting`, detail: 'No stats in the last 5 min' });
    else {
      const hot = h.stats.filter((s) => s.warn);
      if (hot.length) out.push({ id: `host-${h.id}`, title: `${h.name}: ${hot.map((s) => STAT_WORDS[s.label] ?? `${s.label} high`).join(', ')}`, detail: hot.map((s) => `${s.label} ${s.value}`).join(' · ') });
    }
  }
  for (const e of data.errors ?? []) if (FEEDS[e]) out.push({ id: `feed-${e}`, title: FEEDS[e], detail: 'Showing the last good data' });
  const net = data.network;
  if (net?.verdict?.ok === false) out.push({ id: 'net-dns', title: net.verdict.text, detail: 'House DNS: see the Network page' });
  const stuck = net?.containers?.stuck?.length ?? 0;
  if (stuck) out.push({ id: 'net-stuck', title: `${stuck} container${stuck === 1 ? '' : 's'} stuck on dead DNS`, detail: 'Restart them from the Network page' });
  return out;
}

/** Pill + header numbers for the whole lab: service issues plus other warnings. */
export function labStatus(data) {
  const s = labSummary(data.lab.services);
  const issues = s.issues + otherWarnings(data).length;
  return { ...s, issues, pill: issues === 0 ? 'All up' : `${issues} warning${issues === 1 ? '' : 's'}`, dot: issues === 0 ? INK.healthy : INK.warning };
}

/** First timed event still to start, for the night screen. */
export function nextEvent(events, now, timeZone) {
  const t = now.getTime();
  const e = events.filter((x) => !x.allDay && Date.parse(x.start) > t).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (!e) return null;
  const s = new Date(e.start);
  const sameDay = dayKey(s, timeZone) === dayKey(now, timeZone);
  const tomorrow = dayKey(s, timeZone) === addDays(dayKey(now, timeZone), 1);
  const when = sameDay || tomorrow || Date.parse(e.start) - t < 18 * 3_600_000 ? clock(s, timeZone) : `${dayLabel(dayKey(s, timeZone)).short} ${clock(s, timeZone)}`;
  return { title: e.title, when };
}

/** One-line lab warning for the night screen, or null when all is well. */
export function nightWarning(data) {
  const s = data.lab.services.find((x) => x.status !== 'up');
  if (s) return `Home lab: ${s.name} ${s.status === 'slow' ? 'slow' : s.status === 'restarting' ? 'restarting' : 'down'}`;
  const o = otherWarnings(data)[0];
  return o ? `Home lab: ${o.title}` : null;
}

/** Chip colours to pick from: distinct in hue and lightness, all readable with white initials. */
export const PALETTE = ['#3A5BC7', '#C0641A', '#13867A', '#7F4FC9', '#C2366F', '#2F7D32', '#9A7412', '#1F6E8C', '#8C4A2F', '#5E5A53', '#5B6B2A', '#1C1B19'];

/** Save a chip colour. Never throws: { ok } or { ok: false, message } ready for a toast. */
export async function requestColor(fetchImpl, body, token) {
  try {
    const res = await fetchImpl('/api/settings/color', {
      method: 'POST',
      headers: { 'x-device-token': token ?? '', 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, message: 'Colour not saved: this tablet has no device token.' };
    return { ok: false, message: `Colour not saved (server said ${res.status}).` };
  } catch {
    return { ok: false, message: 'Colour not saved: the home server is not reachable.' };
  }
}

/**
 * Fit service groups into the 3×2 grid. A group with more rows than a card holds takes a free
 * second cell (tall card) when there is one; otherwise it shows its problems first and "+N more".
 */
export function layoutGroups(groups, { cells = 6, rows = 4 } = {}) {
  let free = Math.max(0, cells - groups.length);
  return groups.map((g) => {
    let span = 1;
    if (g.items.length > rows && free > 0) {
      span = 2;
      free--;
    }
    const cap = span === 2 ? rows * 2 + 1 : rows;
    const ordered = [...g.items.filter(isIssue), ...g.items.filter((s) => !isIssue(s))];
    const fit = fitList(g.items.length > cap ? ordered : g.items, cap);
    return { ...g, span, shown: fit.shown, more: fit.more };
  });
}

// ---- Network page ----

/** 1454824804 -> "1.4 GB"; null -> "–". Decimal units, as phones and routers show them. */
export function formatBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '–';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${i === 0 ? Math.round(v) : v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** 49971 -> "49,971" (no locale surprises on the tablet). */
export function formatCount(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Seconds -> "40 s", "3 min", "2 h", "4 d". */
export function shortAge(s) {
  if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return null;
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} d`;
}

const STATION_INK = { true: INK.healthy, false: INK.warning, null: '#C9C4BA' };

/**
 * Everything the Network page shows, worked out once so the web page and the tablet app agree.
 * `net` is /api/state's `network` block (null when the page is off).
 */
export function networkView(net, now) {
  if (!net) return null;
  const nowS = now.getTime() / 1000;
  const path = net.path.map((s, i) => ({
    ...s,
    dot: STATION_INK[String(s.ok)],
    caption: s.ok === false ? s.detail || 'not answering' : s.ok === null ? (i === 0 ? '' : 'unknown') : s.ms != null ? `${s.ms} ms` : s.id === 'home' ? 'asking' : 'reached',
    // the line into a station is good only if both ends are
    lineOk: i === 0 ? null : s.link === false ? false : path_ok(net.path[i - 1].ok, s.ok)
  }));
  const ph = net.pihole;
  const pihole = ph
    ? {
        queries: formatCount(ph.queries),
        blockedPct: ph.percent == null ? null : Math.max(0, Math.min(100, ph.percent)),
        blockedText: ph.blocked == null ? '' : `${formatCount(ph.blocked)} blocked`,
        percentText: ph.percent == null ? '–' : `${ph.percent}%`,
        top: ph.topBlocked,
        clients: ph.clients == null ? null : `${ph.clients} device${ph.clients === 1 ? '' : 's'}`,
        warn: ph.blocking === false,
        status: ph.blocking === false ? 'Blocking is off' : ph.blocking === true ? 'Blocking ads' : 'Blocking unknown'
      }
    : null;
  const v = net.vpn;
  const vpn = v
    ? {
        up: v.up,
        title: v.up ? 'Connected' : 'Not connected',
        detail: v.handshakeAgeS == null ? 'Never connected since the tunnel started' : `Last handshake ${shortAge(v.handshakeAgeS)} ago`,
        down: formatBytes(v.rx),
        upload: formatBytes(v.tx)
      }
    : null;
  const devices = net.devices
    ? net.devices.map((d) => {
        const seen = d.lastSeen ? shortAge(nowS - Date.parse(d.lastSeen) / 1000) : null;
        return { ...d, status: d.self ? 'this server' : d.online ? 'online' : seen ? `seen ${seen} ago` : 'offline' };
      })
    : null;
  const online = devices ? devices.filter((d) => d.online).length : 0;
  const c = net.containers;
  let containers = null;
  if (c) {
    const restarting = c.restarting?.length ?? 0;
    const n = c.stuck.length;
    containers = {
      stuck: c.stuck,
      restartable: c.restartable,
      restarting,
      warn: n > 0 || Boolean(c.blind),
      text: restarting
        ? `Restarting ${restarting} container${restarting === 1 ? '' : 's'}…`
        : n
          ? `${n} container${n === 1 ? ' is' : 's are'} stuck on a dead DNS address`
          : c.blind
            ? `Container DNS check is blind: ${c.blind}`
            : `All ${c.checked} containers can look up names`,
      detail: n ? c.stuck.join(', ') : '',
      button: !restarting && c.restartable.length ? `Restart ${c.restartable.length}` : null,
      skipped: c.stuck.filter((x) => !c.restartable.includes(x))
    };
  }
  return {
    verdict: net.verdict,
    path,
    pihole,
    vpn,
    devices,
    devicesSummary: devices ? `${online} of ${devices.length} online` : '',
    containers,
    stale: net.stale ?? []
  };
}

function path_ok(a, b) {
  if (a === false || b === false) return false;
  if (a === null || b === null) return null;
  return true;
}

/** POST /api/dns/restart-stuck. */
export async function requestRestartStuck(fetchImpl, token) {
  let res;
  try {
    res = await fetchImpl('/api/dns/restart-stuck', { method: 'POST', headers: { 'x-device-token': token ?? '' } });
  } catch {
    return { ok: false, status: 0, error: 'the home server is not reachable' };
  }
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.ok) return { ok: true, names: body.names ?? [] };
  return { ok: false, status: res.status, error: body.error ?? `HTTP ${res.status}` };
}

// ---- Task 231: the Jellyfin page ----

/** 125 → "2:05", 3725 → "1:02:05". */
export function clockText(s) {
  if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) return '';
  const t = Math.floor(s);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** "added 3 h ago" style, for recently added and today's plays. */
export function sinceText(iso, now) {
  const t = Date.parse(iso ?? '');
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((now.getTime() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

const METHOD = {
  direct: { label: 'Direct play', ink: '#1A7A52', bg: '#E8F5EF' },
  remux: { label: 'Direct stream', ink: '#1A7A52', bg: '#E8F5EF' },
  audio: { label: 'Audio converted', ink: '#2A46A0', bg: '#E9EDFA' },
  transcode: { label: 'Transcoding', ink: '#8A5A0B', bg: '#FBF0E0' }
};

const n0 = (n) => (typeof n === 'number' ? n.toLocaleString('en-GB') : '0');
const plural = (n, one, many) => `${n0(n)} ${n === 1 ? one : many}`;

/** Between polls a playing stream's position moves on at most this long (offline: it stops). */
export const JF_EXTRAPOLATE_MAX_S = 120;

/**
 * What the Jellyfin page shows. Between polls the position of a playing (not paused) stream moves
 * on with this device's clock, from when the data arrived here (the tablet's clock may not match
 * the server's), and for at most JF_EXTRAPOLATE_MAX_S.
 */
/** At most this many streams fit on the page; the rest are counted in the header. */
export const JF_MAX_SHOWN = 4;

export function jellyfinView(j, now, receivedAt, maxShown = JF_MAX_SHOWN) {
  if (!j) return null;
  const since = typeof receivedAt === 'number' ? Math.min(JF_EXTRAPOLATE_MAX_S, Math.max(0, (now.getTime() - receivedAt) / 1000)) : 0;
  const all = j.streams ?? [];
  const hidden = Math.max(0, all.length - maxShown) + (j.more ?? 0);
  const streams = all.slice(0, maxShown).map((s) => {
    let pos = s.positionS;
    if (pos != null && !s.paused) pos += since;
    if (pos != null && s.runtimeS != null) pos = Math.min(pos, s.runtimeS);
    const pct = pos != null && s.runtimeS ? Math.max(0, Math.min(100, (pos / s.runtimeS) * 100)) : null;
    const m = METHOD[s.method] ?? null;
    const how = [];
    if (s.method === 'transcode' || s.method === 'audio') {
      if (s.reasons?.length) how.push(s.reasons.join(', '));
      if (s.transcode?.to) how.push(`to ${s.transcode.to}`);
      if (s.transcode?.hw) how.push(`${s.transcode.hw.toUpperCase()} hardware`);
      if (s.transcode?.fps) how.push(`${s.transcode.fps} fps`);
    }
    const quality = [s.video, s.audio, s.mbps != null ? `${s.mbps} Mbps` : null, s.subtitles ? `Subs: ${s.subtitles}` : null].filter(Boolean).join(' · ');
    return {
      ...s,
      pct,
      time: pos != null && s.runtimeS ? `${clockText(pos)} of ${clockText(s.runtimeS)}` : pos != null ? clockText(pos) : '',
      left: pos != null && s.runtimeS && !s.paused ? `${Math.max(1, Math.round((s.runtimeS - pos) / 60))} min left` : '',
      method: m,
      how: how.join(' · '),
      who: [s.device, s.user].filter(Boolean).join(' · '),
      quality
    };
  });
  let headline;
  let tone = 'ok';
  if (j.up === false) {
    headline = "Jellyfin isn't answering";
    tone = 'warn';
  } else if (j.up == null) {
    headline = 'Checking Jellyfin…';
    tone = 'muted';
  } else if (!streams.length) headline = 'Nothing playing';
  else if (j.playing === 0) headline = all.length === 1 ? 'Paused' : `${all.length} paused`;
  else headline = `${j.playing} playing now`;
  const parts = [];
  if (j.transcoding) parts.push(plural(j.transcoding, 'transcoding', 'transcoding'));
  const paused = all.filter((s) => s.paused).length;
  if (paused && j.playing) parts.push(`${paused} paused`);
  if (hidden) parts.push(`+${hidden} more not shown`);
  const t = j.today;
  const today = t
    ? {
        videos: t.videos,
        songs: t.songs,
        text: t.videos || t.songs ? [t.videos ? plural(t.videos, 'video', 'videos') : null, t.songs ? plural(t.songs, 'song', 'songs') : null].filter(Boolean).join(' and ') + ' today' : 'Nothing watched yet today',
        week: `${plural(t.week?.videos ?? 0, 'video', 'videos')} and ${plural(t.week?.songs ?? 0, 'song', 'songs')} in the last 7 days`,
        devices: t.devices ?? [],
        recent: (t.recent ?? []).map((p) => ({ ...p, ago: sinceText(p.at, now) }))
      }
    : null;
  const c = j.counts;
  return {
    headline,
    tone,
    sub: parts.join(' · '),
    streams,
    idle: j.idle ?? [],
    today,
    recent: (j.recent ?? []).map((r) => ({ ...r, ago: r.addedAt ? sinceText(r.addedAt, now) : '' })),
    library: c ? [plural(c.movies, 'film', 'films'), plural(c.series, 'show', 'shows'), plural(c.episodes, 'episode', 'episodes'), plural(c.albums, 'album', 'albums')] : null,
    tasks: (j.tasks ?? []).map((x) => (x.percent != null ? `${x.name} ${x.percent}%` : x.name)),
    server: j.server ? [j.server.version ? `Jellyfin ${j.server.version}` : null, j.server.restartPending ? 'restart pending' : null].filter(Boolean).join(' · ') : ''
  };
}

/*
 * "Now playing" takes over the wall. Like a Live Activity:
 * it shows itself when something starts playing and nobody is using the wall, steps back when
 * playback ends, never interrupts a hand on the screen, and stays dark at night.
 */
export const TAKEOVER_IDLE_MS = 60_000; // nobody touched the wall for this long
export const TAKEOVER_END_MS = 60_000; // "Finished" shows this long before the calendar returns
export const TAKEOVER_PAUSED_MS = 10 * 60_000; // everything paused this long: back to the calendar

export const TAKEOVER_FORGET_MS = 10 * 60_000; // a title gone this long is forgotten (not the Next Up gap between episodes)

/**
 * `shown` and `dismissed` map a takeoverKey to when it was last seen playing; `downAt` is when
 * Jellyfin stopped answering.
 */
export const takeoverInit = () => ({ open: false, by: null, shown: {}, dismissed: {}, endedAt: null, downAt: null });

/**
 * One title on one screen: the next episode of the same show is the same key (no re-takeover after
 * Back). Music is one key per screen, so Back on music lasts past the next song.
 */
export const takeoverKey = (s) => (s.kind === 'audio' ? `${s.device}|audio` : `${s.device}|${s.title}`);

const remember = (map, keys, now) => {
  const out = { ...map };
  for (const k of keys) out[k] = now;
  return out;
};

/**
 * Next takeover state. `by` is 'auto' (opened itself) or 'user' (pill). A title stays in `shown`
 * and `dismissed` until it has not been seen for TAKEOVER_FORGET_MS. `night` is the night screen;
 * `nightWindow` the night hours even while a tap keeps the screen awake: no auto-open then, and
 * titles playing at night count as shown, so they do not open the wall in the morning.
 * While Jellyfin is not answering nothing else changes, but an open takeover closes after
 * TAKEOVER_END_MS of outage once nobody has touched the wall for as long.
 */
export function takeoverStep(st, j, { now, lastTouch, night, nightWindow = false, returnMs = 120_000 }) {
  if (!j) return takeoverInit();
  if (j.up !== true) {
    const downAt = st.downAt ?? now;
    if (st.open && now - downAt >= TAKEOVER_END_MS && now - lastTouch >= TAKEOVER_END_MS) return { ...st, open: false, by: null, endedAt: null, downAt };
    return st.downAt === downAt ? st : { ...st, downAt };
  }
  const streams = j.streams ?? [];
  const keys = streams.map(takeoverKey);
  const playing = streams.filter((s) => !s.paused).map(takeoverKey);
  // keys seen now are refreshed; keys not seen for TAKEOVER_FORGET_MS are forgotten
  const refresh = (map) => {
    const out = {};
    for (const [k, at] of Object.entries(map)) {
      const t = keys.includes(k) ? now : at;
      if (now - t < TAKEOVER_FORGET_MS) out[k] = t;
    }
    return out;
  };
  const dismissed = refresh(st.dismissed);
  let shown = refresh(st.shown);
  let { open, by, endedAt } = st;
  if (night) {
    open = false;
    by = null;
    endedAt = null;
  }
  if (night || nightWindow) shown = remember(shown, playing, now);
  else if (!open && playing.some((k) => !(k in shown) && !(k in dismissed)) && now - lastTouch >= TAKEOVER_IDLE_MS) {
    open = true;
    by = 'auto';
    endedAt = null;
  }
  if (open) {
    shown = remember(shown, keys, now);
    if (playing.length) endedAt = null;
    else {
      endedAt = endedAt ?? now;
      // opened by hand: it stays until the lab timeout has passed both since the end and since the last touch
      const close = by === 'user' ? now - Math.max(endedAt, lastTouch) >= Math.max(returnMs, TAKEOVER_END_MS) : now - endedAt >= (streams.length ? TAKEOVER_PAUSED_MS : TAKEOVER_END_MS);
      if (close) {
        open = false;
        by = null;
        endedAt = null;
      }
    }
  }
  return { open, by, shown, dismissed, endedAt, downAt: null };
}

/** The pill opens Now playing by hand. */
export function takeoverOpen(st, j, now = Date.now()) {
  const keys = (j?.streams ?? []).map(takeoverKey);
  return { ...st, open: true, by: 'user', endedAt: null, shown: remember(st.shown, keys, now) };
}

/** Back: closed until a different title starts (or this one has been gone for TAKEOVER_FORGET_MS). */
export function takeoverClose(st, j, now = Date.now()) {
  const keys = (j?.streams ?? []).map(takeoverKey);
  return { ...st, open: false, by: null, endedAt: null, dismissed: remember(st.dismissed, keys, now) };
}

/** Seconds until an auto takeover with nothing playing goes back to the calendar, else null. */
export function takeoverEndsIn(st, j, now) {
  if (!st.open || st.by !== 'auto' || st.endedAt == null || (j?.streams ?? []).length) return null;
  return Math.min(TAKEOVER_END_MS / 1000, Math.max(0, Math.ceil((TAKEOVER_END_MS - (now - st.endedAt)) / 1000)));
}

/** The calendar header pill: what plays now, or the day's count when nothing does. */
export function nowPlayingPill(j) {
  if (!j) return null;
  const playing = j.up === true ? (j.streams ?? []).filter((s) => !s.paused) : [];
  if (playing.length) {
    const s = playing[0];
    const others = playing.length - 1 + (j.more ?? 0);
    return { live: true, text: `${s.title} · ${s.device}`, extra: others > 0 ? `+${others}` : '' };
  }
  const n = j.today?.videos ?? 0;
  return { live: false, text: n ? `Jellyfin · ${n} today` : 'Jellyfin', extra: '' };
}

/** Where each page sits in the swipe track: Network only when the server has it on. */
export function pageLayout(data) {
  const ids = ['calendar', 'lab'];
  if (data?.network) ids.push('network');
  return { ids, count: ids.length, index: (id) => ids.indexOf(id) };
}
