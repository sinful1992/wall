import { readFile, readdir, statfs, stat } from 'node:fs/promises';
import { join } from 'node:path';

const STALE_MS = 5 * 60_000;

export function cpuTimes(line) {
  const n = String(line ?? '').trim().split(/\s+/).slice(1).map(Number);
  if (n.length < 4 || n.some((x) => !Number.isFinite(x))) return null;
  const idle = n[3] + (n[4] ?? 0);
  const total = n.reduce((a, b) => a + b, 0);
  return { idle, total };
}

export function cpuPercent(a, b) {
  if (!a || !b || b.total <= a.total) return null;
  return Math.round(100 * (1 - (b.idle - a.idle) / (b.total - a.total)));
}

export function memPercent(meminfo) {
  const get = (k) => Number((String(meminfo).match(new RegExp(`^${k}:\\s+(\\d+)`, 'm')) ?? [])[1]);
  const total = get('MemTotal');
  const avail = get('MemAvailable');
  if (!total || !Number.isFinite(avail)) return null;
  return Math.round(100 * (1 - avail / total));
}

export function dfPercent(line) {
  const m = String(line ?? '').match(/\s(\d+)%\s/);
  return m ? Number(m[1]) : null;
}

export function firstNumber(text) {
  const m = String(text ?? '').match(/-?\d+(\.\d+)?/);
  return m ? Math.round(Number(m[0])) : null;
}

export function formatUptime(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const d = Math.floor(seconds / 86400);
  if (d >= 1) return `up ${d} d`;
  const h = Math.floor(seconds / 3600);
  return h >= 1 ? `up ${h} h` : `up ${Math.max(1, Math.floor(seconds / 60))} min`;
}

/** Split a "#section" text blob (from scripts/host-stats.sh) into its sections. */
export function sections(text) {
  const out = {};
  let cur = null;
  for (const line of String(text).split('\n')) {
    const m = line.match(/^#(\w+)\s*(.*)$/);
    if (m) {
      cur = m[1];
      out[cur] = m[2] ? `${m[2]}\n` : '';
    } else if (cur) out[cur] += `${line}\n`;
  }
  return out;
}

export function stat3(label, pct, suffix = '%') {
  return { label, value: pct == null ? '–' : `${pct}${suffix}`, pct, warn: pct != null && pct > 80 };
}

function hostView(host, { cpu, mem, disk, temp, uptime }) {
  return {
    id: host.id,
    name: host.name,
    kind: [host.kind, formatUptime(uptime)].filter(Boolean).join(' · '),
    color: host.color,
    online: true,
    stats: [stat3('CPU', cpu), host.disk ? stat3('Disk', disk) : stat3('RAM', mem), stat3('Temp', temp, '°')]
  };
}

function offline(host, why) {
  return { id: host.id, name: host.name, kind: [host.kind, why].filter(Boolean).join(' · '), color: host.color, online: false, stats: [] };
}

/** Highest temperature from hwmon (preferred) or thermal zones, in °C. */
export async function readTemp(sysRoot = '/sys/class') {
  let best = null;
  const take = (milli) => {
    const c = Math.round(Number(milli) / 1000);
    if (Number.isFinite(c) && c > 0 && c < 130 && (best == null || c > best)) best = c;
  };
  for (const [dir, pattern] of [['hwmon', /^temp\d+_input$/], ['thermal', /^temp$/]]) {
    let entries = [];
    try {
      entries = await readdir(join(sysRoot, dir));
    } catch {
      continue;
    }
    for (const e of entries) {
      let files = [];
      try {
        files = await readdir(join(sysRoot, dir, e));
      } catch {
        continue;
      }
      for (const f of files.filter((x) => pattern.test(x))) {
        try {
          take(await readFile(join(sysRoot, dir, e, f), 'utf8'));
        } catch {
          /* sensor not readable */
        }
      }
    }
    if (best != null) return best;
  }
  return best;
}

export function createHosts({ hosts, procRoot = '/proc', sysRoot = '/sys/class', hostfs = '/', dataDir = '/data', now = () => Date.now() }) {
  const prevCpu = new Map();

  async function local(host) {
    const [statText, meminfo, uptime] = await Promise.all([
      readFile(join(procRoot, 'stat'), 'utf8'),
      readFile(join(procRoot, 'meminfo'), 'utf8'),
      readFile(join(procRoot, 'uptime'), 'utf8')
    ]);
    const cur = cpuTimes(statText.split('\n')[0]);
    const cpu = cpuPercent(prevCpu.get(host.id), cur);
    prevCpu.set(host.id, cur);
    let disk = null;
    if (host.disk) {
      try {
        const s = await statfs(join(hostfs, host.disk));
        disk = Math.round(100 * (1 - s.bavail / s.blocks));
      } catch {
        disk = null;
      }
    }
    return hostView(host, { cpu, mem: memPercent(meminfo), disk, temp: await readTemp(sysRoot), uptime: Number(uptime.trim().split(/\s+/)[0]) });
  }

  async function fromFile(host) {
    const file = join(dataDir, 'hosts', `${host.id}.txt`);
    const st = await stat(file);
    if (now() - st.mtimeMs > STALE_MS) return offline(host, 'no data');
    const s = sections(await readFile(file, 'utf8'));
    return hostView(host, {
      cpu: cpuPercent(cpuTimes(s.stat1), cpuTimes(s.stat2)),
      mem: memPercent(s.meminfo ?? ''),
      disk: dfPercent(s.df),
      temp: firstNumber(s.temp),
      uptime: Number(String(s.uptime ?? '').trim().split(/\s+/)[0])
    });
  }

  return async function load() {
    return Promise.all(
      hosts.map(async (h) => {
        try {
          return h.source === 'local' ? await local(h) : await fromFile(h);
        } catch {
          return offline(h, 'no data');
        }
      })
    );
  };
}
