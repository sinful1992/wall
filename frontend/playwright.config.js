import { defineConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 8327);

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 800 },
    timezoneId: 'Europe/London',
    hasTouch: true
  },
  webServer: {
    command: 'node ../backend/src/index.js',
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    env: { MOCK: '1', STATIC_DIR: 'dist', PORT: String(PORT), TZ: 'Europe/London', DATA_DIR: '/tmp/wd-e2e', MOCK_DELAY_SCALE: '0.05', MOCK_RESTART_MS: '1500', MOCK_POLL_SECONDS: '2', MOCK_LAB_RETURN_SECONDS: '20' }
  }
});
