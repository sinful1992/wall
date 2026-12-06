import { readFileSync, writeFileSync, renameSync } from 'node:fs';

const HOUR_MS = 3_600_000;
const KEEP_HOURS = 30 * 24;
const RANK = { up: 0, slow: 1, down: 2 };

export function formatMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/** One HTTP check: any reply below 500 counts as alive; slower than slowMs is "slow". */
export async function httpCheck(check, fetchImpl = fetch, clock = () => performance.now()) {
  const t0 = clock();
  try {
    const res = await fetchImpl(check.url, { signal: AbortSignal.timeout(check.timeoutMs), redirect: 'manual' });
    const ms = res.latencyMs ?? clock() - t0; // mock replies report their simulated latency
    await res.body?.cancel?.();
    if (res.status >= 500) return { status: 'down', ms, detail: `HTTP ${res.status}` };
    if (ms > check.slowMs) return { status: 'slow', ms, detail: `Responding in ${formatMs(ms)}` };
    return { status: 'up', ms, detail: '' };
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return { status: 'down', ms: null, detail: timeout ? 'Not responding' : 'Unreachable' };
  }
}

export function containerStatus(info) {
  if (!info.exists) return { status: 'down', detail: 'Container missing' };
  if (!info.running) return { status: 'down', detail: 'Container stopped' };
  if (info.health === 'unhealthy') return { status: 'down', detail: 'Unhealthy' };
  if (info.health === 'starting') return { status: 'slow', detail: 'Starting' };
  return { status: 'up', detail: '' };
}

/** Uptime ledger: per hour, how many service checks were not down. Saved to a small JSON file. */
export function createLedger(path, now = () => Date.now()) {
  let hours = {};
  if (path) {
    try {
      hours = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      hours = {};
    }
  }
  return {
    record(okCount, total) {
      const h = Math.floor(now() / HOUR_MS);
      const [ok, all] = hours[h] ?? [0, 0];
      hours[h] = [ok + okCount, all + total];
      for (const k of Object.keys(hours)) if (Number(k) <= h - KEEP_HOURS) delete hours[k];
      if (path) {
        try {
          writeFileSync(`${path}.tmp`, JSON.stringify(hours));
          renameSync(`${path}.tmp`, path);
        } catch {
          /* a read-only data dir only loses the uptime history */
        }
      }
    },
    percent() {
      let ok = 0;
      let all = 0;
      for (const [o, a] of Object.values(hours)) {
        ok += o;
        all += a;
      }
      return all ? Math.floor((ok / all) * 10000) / 100 : null;
    }
  };
}

/**
 * Health checker. Holds the last result, the time each service went bad ("since"),
 * and which services are restarting; a restart shows until the next check after it ends.
 */
export function createHealth({ services, docker, fetchImpl = fetch, ledger = createLedger(null), now = () => Date.now() }) {
  const since = new Map();
  const restarting = new Map(); // id -> { done: boolean }
  let last = { checkedAt: null, services: [] };

  async function checkOne(svc) {
    let result = { status: 'up', ms: null, detail: '' };
    if (svc.container && docker) {
      try {
        const c = containerStatus(await docker.inspect(svc.container));
        if (RANK[c.status] > RANK[result.status]) result = { ...result, ...c };
      } catch {
        result = { ...result, status: 'down', detail: 'Docker unavailable' };
      }
    }
    if (svc.check && result.status !== 'down') {
      const h = await httpCheck(svc.check, fetchImpl);
      result = RANK[h.status] >= RANK[result.status] ? h : { ...result, ms: h.ms };
    }
    return result;
  }

  async function run() {
    const results = await Promise.all(services.map(checkOne));
    const t = now();
    const out = services.map((svc, i) => {
      const r = results[i];
      if (r.status === 'up') since.delete(svc.id);
      else if (!since.has(svc.id)) since.set(svc.id, t);
      const rs = restarting.get(svc.id);
      let status = r.status;
      if (rs) {
        if (rs.done) restarting.delete(svc.id);
        else status = 'restarting';
      }
      return {
        id: svc.id,
        name: svc.name,
        group: svc.group,
        host: svc.host,
        status,
        ms: r.ms == null ? null : Math.round(r.ms),
        detail: r.detail,
        since: since.has(svc.id) ? new Date(since.get(svc.id)).toISOString() : null,
        restartable: svc.restart
      };
    });
    ledger.record(results.filter((r) => r.status !== 'down').length, results.length);
    last = { checkedAt: new Date(t).toISOString(), services: out };
    return last;
  }

  function markRestarting(id) {
    restarting.set(id, { done: false });
    last = {
      ...last,
      services: last.services.map((s) => (s.id === id ? { ...s, status: 'restarting' } : s))
    };
  }

  function markRestarted(id) {
    const rs = restarting.get(id);
    if (rs) rs.done = true;
  }

  return {
    run,
    markRestarting,
    markRestarted,
    isRestarting: (id) => restarting.has(id) && !restarting.get(id).done,
    snapshot: () => last,
    uptime: () => ledger.percent()
  };
}
