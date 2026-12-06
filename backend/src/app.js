import { createCalendarSource } from './calendar.js';
import { createHealth, createLedger } from './health.js';
import { createHosts } from './hosts.js';
import { createWeatherSource } from './weather.js';
import { createMockDocker, createMockFetch, mockEvents, mockHosts, mockNotes, mockWeather } from './mock.js';
import { dateKey, notesFor } from './time.js';
import { join } from 'node:path';
import { createSettings } from './settings.js';
import { createActivity } from './activity.js';
import { createServerInfo } from './serverinfo.js';
import { createNetwork } from './network.js';
import { mockNetFiles, mockProbe, createMockJellyfinFetch } from './mock.js';
import { createJellyfin } from './jellyfin.js';

const MIN = 60_000;

/**
 * Wires the data sources together and keeps the last good value of each,
 * so a failing source never blanks the screen. `tick()` refreshes whatever is due.
 */
export function createApp({ config, mock = false, docker, fetchImpl = fetch, dataDir = '/data', now = () => Date.now(), hostsOptions = {}, mockDelayScale = 1, mockRestartMs = 3000, networkOptions = {}, jellyfinOptions = {}, version = '0.0.0', sha = null }) {
  const restarted = new Set();
  let settings = createSettings(mock ? null : join(dataDir, 'settings.json'));
  const svcDocker = mock ? createMockDocker(restarted, mockRestartMs) : docker;
  const svcFetch = mock ? createMockFetch(config.services, restarted, mockDelayScale) : fetchImpl;
  const health = createHealth({
    services: config.services,
    docker: svcDocker,
    fetchImpl: svcFetch,
    ledger: createLedger(mock ? null : join(dataDir, 'uptime.json'), now),
    now
  });
  const activity = createActivity(mock ? null : join(dataDir, 'activity.json'), now);
  const serverInfo = createServerInfo({ version, sha: mock ? null : sha });
  const people = [...config.people, { id: null, name: config.everyone.name, calendars: config.everyone.calendars, showNotes: config.everyone.showNotes }];
  const calendar = mock ? null : createCalendarSource({ people, fetchImpl });
  const weather = mock ? null : createWeatherSource({ location: config.location, timezone: config.timezone, fetchImpl });
  const hosts = mock ? null : createHosts({ hosts: config.hosts, dataDir, ...hostsOptions });
  const network = config.network
    ? createNetwork({
        network: config.network,
        services: config.services,
        dataDir,
        docker: svcDocker,
        activity,
        now,
        ...(mock ? { probe: mockProbe, load: async () => mockNetFiles(restarted, now) } : {}),
        ...networkOptions
      })
    : null;
  const jellyfin = config.jellyfin
    ? createJellyfin({ jellyfin: config.jellyfin, fetchImpl: mock ? createMockJellyfinFetch(now) : fetchImpl, now, timeZone: config.timezone, ...jellyfinOptions })
    : null;

  const state = {
    weather: mock ? mockWeather() : null,
    events: [],
    hosts: mock ? mockHosts() : [],
    errors: {}
  };
  const due = { calendar: 0, weather: 0 };

  async function refresh(name, fn) {
    try {
      await fn();
      delete state.errors[name];
    } catch (err) {
      state.errors[name] = err.message;
    }
  }

  async function tick() {
    const t = now();
    const jobs = [refresh('health', () => health.run())];
    if (network) jobs.push(refresh('network', () => network.refresh()));
    if (jellyfin) jobs.push(refresh('jellyfin', () => jellyfin.refresh()));
    if (!mock) {
      jobs.push(refresh('hosts', async () => (state.hosts = await hosts())));
      if (t >= due.calendar) {
        due.calendar = t + 5 * MIN;
        jobs.push(
          refresh('calendar', async () => {
            const r = await calendar(new Date(t));
            state.events = r.events;
            if (r.errors.length) throw new Error(r.errors.join('; '));
          })
        );
      }
      if (t >= due.weather) {
        due.weather = t + 15 * MIN;
        jobs.push(refresh('weather', async () => (state.weather = (await weather()) ?? state.weather)));
      }
    }
    await Promise.all(jobs);
  }

  function snapshot() {
    const t = new Date(now());
    const lab = health.snapshot();
    const look = settings.apply(config);
    return {
      mock,
      generatedAt: t.toISOString(),
      config: {
        timezone: config.timezone,
        pollSeconds: config.pollSeconds,
        labReturnSeconds: config.labReturnSeconds,
        night: config.night,
        everyone: { name: look.everyone.name, color: look.everyone.color },
        people: look.people.map(({ id, name, initial, color }) => ({ id, name, initial, color })),
        hosts: look.hosts.map(({ id, name, color }) => ({ id, name, color })),
        groups: config.groups
      },
      weather: state.weather,
      events: mock ? mockEvents(t, config.timezone) : state.events,
      notes: notesFor(mock ? mockNotes(t, config.timezone) : config.notes, dateKey(t, config.timezone)),
      lab: { checkedAt: lab.checkedAt, uptime30d: mock ? 99.98 : health.uptime(), services: lab.services, hosts: state.hosts, activity: activity.list() },
      network: network ? network.snapshot() : null,
      jellyfin: jellyfin ? jellyfin.snapshot() : null,
      server: serverInfo(),
      errors: Object.keys(state.errors)
    };
  }

  /** Restarts one allow-listed service; `by` (tablet, web or group) goes to the activity list. */
  async function restart(id, by = 'web') {
    const svc = config.services.find((s) => s.id === id);
    health.markRestarting(id);
    const settle = activity.start({ id, name: svc.name, by });
    let ok = false;
    try {
      await svcDocker.restart(svc.container);
      ok = true;
    } finally {
      health.markRestarted(id);
      settle(ok);
    }
  }

  /** Restartable services of a group that are down or slow and not already restarting. */
  function groupCandidates(group) {
    const byId = new Map(health.snapshot().services.map((s) => [s.id, s]));
    return config.services.filter((s) => s.group === group && s.restart && s.container && ['down', 'slow'].includes(byId.get(s.id)?.status) && !health.isRestarting(s.id)).map((s) => s.id);
  }

  async function logs(id, lines) {
    const svc = config.services.find((s) => s.id === id);
    return svcDocker.logs(svc.container, lines);
  }

  const setColor = (body) => settings.setColor(config, body);

  /** MOCK only: back to the design's starting state (used between e2e tests). */
  async function resetMock() {
    restarted.clear();
    settings = createSettings(null);
    await health.run();
    network?.reset();
    await network?.refresh();
  }

  /** "Restart affected": containers the latest DNS check found stuck. */
  const restartStuck = (by) => (network ? network.restartStuck(by) : { status: 404, error: 'network page is off' });

  /** A poster for the Jellyfin page (only ids in the current snapshot), or null. */
  const jellyfinImage = async (id) => (jellyfin ? jellyfin.image(id) : null);

  return { tick, snapshot, jellyfinImage, restart, restartStuck, groupCandidates, logs, setColor, resetMock, mock, health, config, state };
}
