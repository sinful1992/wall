import ical from 'node-ical';

import { addDays } from './time.js';

const DAY_MS = 86_400_000;

/** Local YYYY-MM-DD from a full-day Date (node-ical gives local midnight in the process zone). */
function localKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function text(value) {
  if (value == null) return '';
  if (typeof value === 'object') return String(value.val ?? '');
  return String(value);
}

/**
 * Turn parsed ICS data into flat event instances that touch [from, to).
 * Timed events carry ISO start/end; all-day events carry startDate/endDate (end exclusive).
 */
export function eventsFromIcs(data, person, from, to) {
  const out = [];
  for (const item of Object.values(data)) {
    if (item?.type !== 'VEVENT' || !item.start) continue;
    if (String(item.status ?? '').toUpperCase() === 'CANCELLED') continue;
    let instances;
    try {
      instances = ical.expandRecurringEvent(item, { from, to, expandOngoing: true });
    } catch {
      continue;
    }
    for (const inst of instances) {
      const title = text(inst.summary) || 'Busy';
      const where = text(inst.event?.location ?? item.location);
      const notes = cleanNotes(inst.event?.description ?? item.description);
      const extra = notes ? { notes } : {};
      const uid = `${person}:${item.uid ?? title}:${inst.start.toISOString()}`;
      if (inst.isFullDay) {
        const startDate = localKey(inst.start);
        let endDate = inst.end ? localKey(inst.end) : addDays(startDate, 1);
        if (endDate <= startDate) endDate = addDays(startDate, 1);
        out.push({ id: uid, person, title, where, allDay: true, startDate, endDate, ...extra });
      } else {
        const end = inst.end && inst.end > inst.start ? inst.end : inst.start;
        out.push({ id: uid, person, title, where, allDay: false, start: inst.start.toISOString(), end: end.toISOString(), ...extra });
      }
    }
  }
  return out;
}

export function sortEvents(events) {
  const key = (e) => (e.allDay ? `${e.startDate}T00:00:00.000Z` : e.start);
  return events.toSorted((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka !== kb) return ka < kb ? -1 : 1;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}

/**
 * Fetch every person's calendars. A calendar that fails keeps its last good events,
 * so one broken feed never empties the screen.
 */
export function createCalendarSource({ people, fetchImpl = fetch, parse = ical.sync.parseICS, days = 8 }) {
  const lastGood = new Map();
  return async function load(now = new Date()) {
    const from = new Date(now.getTime() - DAY_MS);
    const to = new Date(now.getTime() + days * DAY_MS);
    const errors = [];
    const all = [];
    for (const person of people) {
      for (const [i, url] of person.calendars.entries()) {
        const key = `${person.id}#${i}`;
        try {
          const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000), headers: { accept: 'text/calendar' } });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = await res.text();
          // a login page, an empty reply or a revoked link answer 200 too: keep the last good events
          if (!/BEGIN:VCALENDAR/i.test(body)) throw new Error('reply is not a calendar');
          let events = eventsFromIcs(parse(body), person.id, from, to);
          if (person.showNotes === false) events = events.map(({ notes, ...e }) => e);
          lastGood.set(key, events);
        } catch (err) {
          errors.push(`${person.name} calendar ${i + 1}: ${err.message}`);
        }
        all.push(...(lastGood.get(key) ?? []));
      }
    }
    return { events: sortEvents(all), errors };
  };
}

const NOTES_MAX = 1500;
const URL_SHOWN_MAX = 48;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** A divider line: ____, -----, =====, ....., ─────, or Google's -::~:~::~:~ */
const SEPARATOR = /^\s*(?:-::~[:~-]*|[_─—=.-]{8,}|[_─—=.-](?:\s?[_─—=.-]){7,})\s*$/;
/** Lines that only exist to join an online meeting (Google Meet, Teams, Zoom, Webex, phone dial-in). */
const MEETING_URL = /\b(?:meet\.google\.com|tel\.meet|teams\.microsoft\.com|teams\.live\.com|aka\.ms\/JoinTeams|zoom\.us|webex\.com|gotomeeting\.com)\b/i;
const linesStarting = (words) => new RegExp(`^\\s*(?:${words.join('|')})`, 'i');
/** Lines that only an online-meeting invite writes: always dropped. */
const MEETING_LINE = linesStarting([
  'join with google meet', 'join zoom meeting', 'microsoft teams meeting', 'microsoft teams need help', 'join teams meeting',
  'join the teams meeting', 'download teams', 'learn more about meet', 'join on your computer, mobile app', 'more phone numbers',
  'for organi[sz]ers: meeting options', 'if you are joining from another device', 'one tap mobile'
]);
/** Ordinary words that are invite lines only inside a note that has a meeting link: "PIN: 4321 for the key safe" stays. */
const MEETING_LINE_IN_INVITE = linesStarting([
  'click here to join', 'join the meeting', 'join on the web', 'join by phone', 'learn more', 'or dial', 'dial-in',
  'meeting id\\s*:', 'meeting options', 'passcode\\s*:', 'password\\s*:', 'pin\\s*:', 'need help\\?', 'find (?:your|a) local number'
]);
/** Paragraphs that are never notes: Google's auto-text and e-mail legal footers. */
const BOILERPLATE = [
  /^this is an event reminder\.?$/i,
  /^this event was created from a message\.?$/i,
  /^this event was created from an e-?mail you received in gmail/i,
  /^to see detailed information for automatically created events like this/i,
  /intended (?:for the named addressee|only for the|solely for the|recipient)/i,
  /if you have received this (?:e-?mail|transmission|message|communication) in error/i,
  /^[^\n]{0,120}registered in england(?: and wales)? (?:no|number|with company)/i
];

/** Outlook writes links as `label<https://…>` and images as `[cid:…]`: keep the label only. */
function tidyLine(line) {
  return line
    .replace(/\[cid:[^\]]*\]/gi, '')
    .replace(/(\S)\s?<(?:https?:|mailto:)[^>\s]*>/gi, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, (url) => {
      if (url.length <= URL_SHOWN_MAX) return url;
      const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0];
      return `${host}/…`;
    })
    .replace(/^(\s*for:\s*)(.*)$/i, (_, head, who) => head + who.split(/\s*\|\s*/).filter(Boolean).join(', '))
    .replace(/[ \t]+$/, '');
}

function fromHtml(s) {
  return s
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<a\b[^>]*?href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) =>
      label.replace(/<[^>]*>/g, '').trim() ? label : href)
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+\d*|#39);/gi, (m, name) => {
      const key = name.toLowerCase();
      if (key in ENTITIES) return ENTITIES[key];
      if (key.startsWith('#x')) return safeChar(parseInt(key.slice(2), 16), m);
      if (key.startsWith('#')) return safeChar(Number(key.slice(1)), m);
      return m;
    });
}

function safeChar(code, fallback) {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : fallback;
}

/**
 * Plain, readable notes from an event DESCRIPTION, or undefined when nothing worth showing is left:
 * HTML turned into text, meeting-join blocks and Google's auto-text dropped, blank runs collapsed,
 * capped at 1500 characters on a word boundary.
 */
export function cleanNotes(raw) {
  let s = text(raw);
  if (!s.trim()) return undefined;
  s = s.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  if (/<\s*br\s*\/?>|<\s*p\s*>|<\s*\/\s*(p|a|div|li|ul|ol|b|i|u|span|strong|em)\s*>|<a\s[^>]*href\s*=|&(nbsp|amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/i.test(s)) s = fromHtml(s);
  const invite = MEETING_URL.test(s) || s.split('\n').some((line) => MEETING_LINE.test(line));
  const kept = s
    .split('\n')
    .filter((line) => !SEPARATOR.test(line) && !MEETING_LINE.test(line) && !MEETING_URL.test(line))
    .filter((line) => !invite || !MEETING_LINE_IN_INVITE.test(line))
    .map(tidyLine);
  const paragraphs = kept
    .join('\n')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p && !BOILERPLATE.some((re) => re.test(p.replace(/\s+/g, ' '))));
  s = paragraphs.join('\n\n').trim();
  if (!s) return undefined;
  if (s.length > NOTES_MAX) {
    const cut = s.slice(0, NOTES_MAX);
    const at = cut.search(/\s\S*$/);
    s = `${(at > NOTES_MAX / 2 ? cut.slice(0, at) : cut).trimEnd()}…`;
  }
  return s;
}
