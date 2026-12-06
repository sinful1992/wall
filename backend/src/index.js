import { mkdirSync, readFileSync } from 'node:fs';
import { createApkSource } from './apk.js';
import { join } from 'node:path';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { createDocker } from './docker.js';
import { createServer } from './server.js';
import { mockConfig } from './mock.js';

function packageVersion() {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

export function startFromEnv(env = process.env) {
  const mock = env.MOCK === '1';
  const config = mock
    ? { ...mockConfig, pollSeconds: Number(env.MOCK_POLL_SECONDS ?? mockConfig.pollSeconds), labReturnSeconds: Number(env.MOCK_LAB_RETURN_SECONDS ?? mockConfig.labReturnSeconds) }
    : loadConfig(env.CONFIG ?? '/config/config.yaml', env);
  for (const w of config.warnings ?? []) console.warn(`config: ${w}`);
  const dataDir = env.DATA_DIR ?? '/data';
  try {
    mkdirSync(join(dataDir, 'hosts'), { recursive: true });
  } catch {
    /* read-only data dir: uptime history is lost on restart, nothing else */
  }
  const app = createApp({
    config,
    mock,
    dataDir,
    version: packageVersion(),
    sha: env.APP_VERSION ?? null,
    mockDelayScale: Number(env.MOCK_DELAY_SCALE ?? 1),
    mockRestartMs: Number(env.MOCK_RESTART_MS ?? 3000),
    docker: createDocker({ socketPath: env.DOCKER_SOCKET ?? '/var/run/docker.sock' }),
    hostsOptions: {
      procRoot: env.HOST_PROC ?? '/proc',
      sysRoot: env.HOST_SYS ?? '/sys/class',
      hostfs: env.HOST_FS ?? '/'
    }
  });
  const server = createServer({ app, staticDir: env.STATIC_DIR ?? null, apk: createApkSource([env.APK_DIR ?? '/app/apk', dataDir]) });
  const port = Number(env.PORT ?? 8226);
  let timer;
  let stopped = false;
  const loop = async () => {
    await app.tick();
    if (!stopped) timer = setTimeout(loop, config.pollSeconds * 1000);
  };
  loop();
  server.listen(port, env.HOST ?? '0.0.0.0', () => console.log(`wall-dashboard on :${port}${mock ? ' (MOCK)' : ''}`));
  return {
    app,
    server,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      server.close();
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { stop } = startFromEnv();
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => (stop(), process.exit(0)));
}
