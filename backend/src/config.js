import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { normaliseNetwork } from './network.js';
import { normaliseJellyfin } from './jellyfin.js';

const HEX = /^#[0-9a-fA-F]{6}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export const DEFAULT_NETWORKS = ['127.0.0.0/8', '::1/128', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'];

class ConfigError extends Error {}

function fail(msg) {
  throw new ConfigError(`config: ${msg}`);
}

/** Replace "env:NAME" with the value of that environment variable, so secrets live in an env file. */
export function resolveSecret(value, env = process.env) {
  if (typeof value !== 'string' || !value.startsWith('env:')) return value;
  const name = value.slice(4);
  const v = env[name];
  if (!v) fail(`environment variable ${name} is not set`);
  return v;
}

/**
 * Calendar addresses: an "env:NAME" whose variable is not set is left out with a warning, so a
 * fresh copy of config.example.yaml starts before any calendar address is added.
 */
function calendarList(list, env, where, warnings) {
  if (!Array.isArray(list ?? [])) fail(`${where}: calendars must be a list`);
  const out = [];
  for (const c of list ?? []) {
    if (typeof c === 'string' && c.startsWith('env:') && !env[c.slice(4)]) {
      warnings.push(`${where}: calendar ${c} skipped (environment variable ${c.slice(4)} is not set; add it to secrets.env)`);
      continue;
    }
    out.push(resolveSecret(c, env));
  }
  return out;
}

function color(value, where) {
  if (!HEX.test(value ?? '')) fail(`${where}: colour must look like #3A5BC7`);
  return value.toUpperCase();
}

function id(value, where) {
  if (!ID.test(value ?? '')) fail(`${where}: id must be lower-case letters, digits, - or _`);
  return value;
}

function unique(list, where) {
  const seen = new Set();
  for (const item of list) {
    if (seen.has(item.id)) fail(`${where}: duplicate id "${item.id}"`);
    seen.add(item.id);
  }
}

/** The TZ variable as a time zone name, or UTC when it is unset or not one Intl knows (e.g. a POSIX rule). */
export function envZone(tz) {
  if (!tz || typeof tz !== 'string') return 'UTC';
  try {
    return new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

export function normalise(raw, env = process.env) {
  if (!raw || typeof raw !== 'object') fail('file is empty');
  const night = raw.night ?? {};
  const warnings = [];
  const cfg = {
    timezone: raw.timezone ?? envZone(env.TZ),
    location: raw.location ?? null,
    pollSeconds: Number(raw.pollSeconds ?? 30),
    labReturnSeconds: Number(raw.labReturnSeconds ?? 120),
    night: {
      start: night.start ?? '22:30',
      end: night.end ?? '06:30',
      idleMinutes: Number(night.idleMinutes ?? 0)
    },
    deviceToken: resolveSecret(raw.deviceToken ?? 'env:DEVICE_TOKEN', env),
    allowNetworks: raw.allowNetworks ?? DEFAULT_NETWORKS,
    allowHosts: (raw.allowHosts ?? []).map(String),
    everyone: {
      name: raw.everyone?.name ?? 'Everyone',
      color: color(raw.everyone?.color ?? '#5E5A53', 'everyone'),
      calendars: calendarList(raw.everyone?.calendars, env, 'everyone', warnings),
      showNotes: raw.everyone?.notes !== false
    },
    people: [],
    notes: [],
    hosts: [],
    services: [],
    groups: [],
    warnings
  };

  if (!(cfg.pollSeconds >= 5)) fail('pollSeconds must be at least 5');
  if (!(cfg.labReturnSeconds >= 10)) fail('labReturnSeconds must be at least 10');
  if (!HHMM.test(cfg.night.start) || !HHMM.test(cfg.night.end)) fail('night.start / night.end must be HH:MM');
  if (!(cfg.night.idleMinutes >= 0)) fail('night.idleMinutes must be 0 or more');
  if (typeof cfg.deviceToken !== 'string' || cfg.deviceToken.length < 16) fail('deviceToken must be at least 16 characters');
  if (cfg.location) {
    const { latitude, longitude } = cfg.location;
    if (typeof latitude !== 'number' || typeof longitude !== 'number') fail('location needs numeric latitude and longitude');
  }

  for (const [i, p] of (raw.people ?? []).entries()) {
    cfg.people.push({
      id: id(p.id, `people[${i}]`),
      name: String(p.name ?? p.id),
      initial: String(p.initial ?? String(p.name ?? p.id).charAt(0)).toUpperCase(),
      color: color(p.color, `people[${i}]`),
      calendars: calendarList(p.calendars, env, `people[${i}]`, warnings),
      showNotes: p.notes !== false // `notes: false` keeps this person's event notes off the wall
    });
  }
  unique(cfg.people, 'people');

  for (const [i, n] of (raw.notes ?? []).entries()) {
    const weekday = WEEKDAYS.indexOf(String(n.weekday ?? '').toLowerCase().slice(0, 3));
    if (weekday < 0) fail(`notes[${i}]: weekday must be mon..sun`);
    const everyWeeks = Number(n.everyWeeks ?? 1);
    if (!(everyWeeks >= 1)) fail(`notes[${i}]: everyWeeks must be 1 or more`);
    if (everyWeeks > 1 && !/^\d{4}-\d{2}-\d{2}$/.test(n.anchor ?? '')) fail(`notes[${i}]: anchor date (YYYY-MM-DD) needed when everyWeeks > 1`);
    cfg.notes.push({ label: String(n.label ?? ''), text: String(n.text ?? ''), weekday, everyWeeks, anchor: n.anchor ?? null });
  }

  for (const [i, h] of (raw.hosts ?? []).entries()) {
    const source = h.source ?? 'local';
    if (!['local', 'file'].includes(source)) fail(`hosts[${i}]: source must be local or file`);
    cfg.hosts.push({
      id: id(h.id, `hosts[${i}]`),
      name: String(h.name ?? h.id),
      kind: String(h.kind ?? ''),
      color: color(h.color ?? '#5E5A53', `hosts[${i}]`),
      source,
      disk: h.disk ?? null
    });
  }
  unique(cfg.hosts, 'hosts');

  const groups = [];
  for (const [i, s] of (raw.services ?? []).entries()) {
    const where = `services[${i}]`;
    if (!s.group) fail(`${where}: group is required`);
    if (s.host && !cfg.hosts.some((h) => h.id === s.host)) fail(`${where}: unknown host "${s.host}"`);
    if (!s.check?.url && !s.container) fail(`${where}: needs check.url or container`);
    if (s.restart && !s.container) fail(`${where}: restart needs container`);
    if (s.check?.url && !/^https?:\/\//.test(s.check.url)) fail(`${where}: check.url must be http(s)`);
    cfg.services.push({
      id: id(s.id, where),
      name: String(s.name ?? s.id),
      group: String(s.group),
      host: s.host ?? null,
      container: s.container ?? null,
      restart: Boolean(s.restart),
      check: s.check?.url
        ? { url: s.check.url, slowMs: Number(s.check.slowMs ?? 1500), timeoutMs: Number(s.check.timeoutMs ?? 5000) }
        : null
    });
    if (!groups.includes(String(s.group))) groups.push(String(s.group));
  }
  unique(cfg.services, 'services');
  cfg.network = normaliseNetwork(raw.network, fail);
  cfg.jellyfin = normaliseJellyfin(raw.jellyfin, fail, (v) => resolveSecret(v, env));
  cfg.groups = raw.groups ? raw.groups.filter((g) => groups.includes(g)).concat(groups.filter((g) => !raw.groups.includes(g))) : groups;
  return cfg;
}

export function loadConfig(path, env = process.env) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    fail(`cannot read ${path}: ${err.code ?? err.message}`);
  }
  return normalise(parse(text), env);
}

export { ConfigError };
