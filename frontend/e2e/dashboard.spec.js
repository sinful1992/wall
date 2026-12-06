import { test, expect } from '@playwright/test';

const TOKEN = 'mock-device-token-0000';

/** Today in London at hh:mm, as a Date, so browser time matches the mock server's "today". */
function londonToday(hhmm) {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const [h, m] = hhmm.split(':').map(Number);
  const guess = Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10), h, m);
  const off = new Date(guess).toLocaleString('en-US', { timeZone: 'Europe/London', timeZoneName: 'shortOffset' }).includes('GMT+1') ? 3_600_000 : 0;
  return new Date(guess - off);
}

async function open(page, { at = '18:42', token = true } = {}) {
  await page.clock.install({ time: londonToday(at) });
  await page.clock.resume();
  await page.goto(token ? `/?token=${TOKEN}` : '/');
  await expect(page.getByTestId('calendar')).toBeVisible();
  // wait for the first health check to land (lab pill leaves the 0-services state)
  await expect(page.getByTestId('lab-pill')).toContainText('3 warnings', { timeout: 15_000 });
}

async function swipe(page, dx) {
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(700 + dx / 2, 400, { steps: 5 });
  await page.mouse.move(700 + dx, 400, { steps: 5 });
  await page.mouse.up();
}

test.beforeEach(async ({ request }) => {
  expect((await request.post('/api/mock/reset')).ok()).toBe(true);
});

const labVisible = (page) => expect(page.getByTestId('lab')).toBeInViewport({ ratio: 0.9 });
const calVisible = (page) => expect(page.getByTestId('calendar')).toBeInViewport({ ratio: 0.9 });

test('calendar screen shows the design content', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('clock')).toHaveText('18:42');
  await expect(page.getByTestId('weather')).toContainText('7°');
  await expect(page.getByTestId('weather')).toContainText('Light rain · H 9° L 4°');
  const today = page.getByTestId('today');
  await expect(today).toContainText('5 events');
  for (const t of ['School run', 'Dentist', 'Swimming', 'Football training', 'Pizza & film night']) await expect(today).toContainText(t);
  await expect(page.getByTestId('note')).toContainText('Bins tonight: recycling (blue)');
  await expect(page.getByTestId('day')).toHaveCount(6);
  await expect(page.getByTestId('day').first()).toContainText('Parkrun');
  await expect(page.getByTestId('day').nth(3)).toContainText('All day');
  expect(page.url()).not.toContain('token=');
  await page.screenshot({ path: 'test-results/calendar.png' });
});

test('calendar shows everyone; tapping a name opens its colour picker', async ({ page }) => {
  await open(page);
  const sam = page.getByRole('button', { name: 'Sam: change colour' });
  await sam.click();
  const sheet = page.getByTestId('color-sheet');
  await expect(sheet).toContainText('Colour for Sam');
  await sheet.getByRole('button', { name: 'Use #2F7D32' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(sam.locator('.cdot')).toHaveCSS('background-color', 'rgb(47, 125, 50)', { timeout: 10_000 });
  await expect(page.getByTestId('today')).toContainText('5 events'); // no filtering
  await page.getByRole('button', { name: 'Everyone: change colour' }).click();
  await page.getByTestId('color-sheet').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('color-sheet')).toHaveCount(0);
});

test('swipe and pills move between calendar and lab', async ({ page }) => {
  await open(page);
  await swipe(page, -500);
  await labVisible(page);
  await expect(page.getByTestId('healthy')).toHaveText('11/12');
  await expect(page.getByTestId('calendar-pill')).toContainText('Calendar · 5 today');
  await page.screenshot({ path: 'test-results/lab.png' });
  await swipe(page, 500);
  await calVisible(page);
  await page.getByTestId('lab-pill').click();
  await labVisible(page);
  await page.getByTestId('calendar-pill').click();
  await calVisible(page);
});

test('a short drag snaps back to the same page', async ({ page }) => {
  await open(page);
  await swipe(page, -80);
  await calVisible(page);
  await swipe(page, 400); // right swipe on the first page goes nowhere
  await calVisible(page);
});

test('grid restart is two-step and can be cancelled', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  const row = page.getByTestId('svc-jelly');
  await row.getByRole('button', { name: 'Restart Jellyfin' }).click();
  await expect(row.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Restart Jellyfin' }).click();
  await row.getByRole('button', { name: 'Restart Jellyfin' }).click();
  await expect(row).toContainText('Restarting…');
  await expect(row).not.toContainText('Restarting…', { timeout: 15_000 });
  await expect(row).toContainText('61 ms');
});

test('attention card restarts Immich until healthy', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  const card = page.getByTestId('attention');
  await expect(card).toContainText('Immich is slow');
  await expect(card).toContainText('Responding in 2.4 s');
  await card.getByRole('button', { name: 'Restart Immich' }).click();
  await card.getByRole('button', { name: 'Yes, restart' }).click();
  await expect(card).toContainText('Restarting…');
  await expect(card).not.toContainText('Immich is', { timeout: 15_000 });
  await expect(card).toContainText('nas-01: disk nearly full');
  await expect(page.getByTestId('healthy')).toHaveText('12/12');
  await page.getByTestId('calendar-pill').click();
  await expect(page.getByTestId('lab-pill')).toContainText('2 warnings');
});

test('no device token: no restart buttons', async ({ page }) => {
  await open(page, { token: false });
  await page.getByTestId('lab-pill').click();
  await expect(page.getByRole('button', { name: /^Restart / })).toHaveCount(0);
});

test('services not on the allow-list have no restart button', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  await expect(page.getByTestId('svc-vw').getByRole('button')).toHaveCount(0);
});

test('server refuses restarts without the right token or for unknown ids', async ({ request }) => {
  expect((await request.post('/api/restart/jelly')).status()).toBe(401);
  expect((await request.post('/api/restart/jelly', { headers: { 'x-device-token': 'wrong-token-wrong-token' } })).status()).toBe(401);
  expect((await request.post('/api/restart/vw', { headers: { 'x-device-token': TOKEN } })).status()).toBe(404);
  expect((await request.post('/api/restart/..%2F..%2Fetc', { headers: { 'x-device-token': TOKEN } })).status()).toBe(404);
  expect((await request.get('/api/restart/jelly')).status()).toBe(405);
});

test('lab screen returns to the calendar after the timeout', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  await labVisible(page);
  await page.clock.fastForward(22_000);
  await calVisible(page);
});

test('night mode shows at 23:30 and a tap wakes the calendar', async ({ page }) => {
  await page.clock.install({ time: londonToday('23:30') });
  await page.clock.resume();
  await page.goto('/');
  const night = page.getByTestId('night');
  await expect(night).toBeVisible();
  await expect(night).toContainText('23:30');
  await expect(night).toContainText('Next: Parkrun at 09:00');
  await expect(night).toContainText('Home lab: Immich slow', { timeout: 15_000 });
  await page.screenshot({ path: 'test-results/night.png' });
  // tap where the Mum chip will appear: it wakes the screen without filtering
  const chipBox = { x: 200, y: 760 };
  await page.mouse.click(chipBox.x, chipBox.y);
  await expect(page.getByTestId('calendar')).toBeVisible();
  await expect(page.getByTestId('today')).toContainText('5 events');
  // goes back to night after two quiet minutes
  await page.clock.fastForward(130_000);
  await expect(page.getByTestId('night')).toBeVisible();
});

test('backend down: last data stays with an offline note', async ({ page }) => {
  await open(page);
  await page.route('**/api/state', (r) => r.abort());
  await page.clock.fastForward(5000);
  await expect(page.getByText('Offline · showing last data')).toBeVisible();
  await expect(page.getByTestId('today')).toContainText('Dentist');
  // a reload while the server is down still shows the cached screen
  await page.reload();
  await expect(page.getByTestId('today')).toContainText('Dentist');
});

test('busy day: overflow shows +N more and long titles are cut', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const first = s.events[0];
    const extra = Array.from({ length: 6 }, (_, i) => ({
      ...first,
      id: `x${i}`,
      title: i === 0 ? 'A very long event title that will never fit in the card at all, really' : `Extra ${i}`
    }));
    s.events = [...s.events, ...extra];
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  const today = page.getByTestId('today');
  await expect(today).toContainText('11 events');
  await expect(today).toContainText(/\+\d+ more/);
  const box = await today.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  const long = today.locator('.title', { hasText: 'A very long' });
  if (await long.count()) {
    const over = await long.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(over).toBe(true);
  }
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1280, height: 736 }, // Fully Kiosk with system bars showing
  { width: 1334, height: 800 }
]) {
  test(`fits ${size.width}x${size.height} without scrolling`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    for (const screen of ['calendar', 'lab']) {
      if (screen === 'lab') await page.getByTestId('lab-pill').click();
      const footerChip = page.getByTestId(screen).getByRole('button', { name: screen === 'lab' ? 'All hosts' : 'Everyone' });
      await expect(footerChip).toBeInViewport();
      const b = await footerChip.boundingBox();
      expect(b.y + b.height).toBeLessThanOrEqual(size.height);
      const scroll = await page.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
      expect(scroll[0]).toBeLessThanOrEqual(scroll[1]);
    }
    // lab header with both pills stays inside the width
    await expect(page.getByTestId('lab')).toBeInViewport({ ratio: 0.99 });
    await page.waitForTimeout(400); // the page slide has finished
    const np = await page.getByTestId('network-pill').boundingBox();
    expect(np.x + np.width).toBeLessThanOrEqual(size.width);
    await page.getByTestId('network-pill').click();
    await expect(page.getByTestId('network')).toBeInViewport({ ratio: 0.9 });
    for (const id of ['pihole-card', 'vpn-card', 'devices-card', 'dns-path']) {
      const b = await page.getByTestId(id).boundingBox();
      expect(b.y + b.height, id).toBeLessThanOrEqual(size.height);
    }
    const last = await page.getByTestId('device').last().boundingBox();
    const card = await page.getByTestId('devices-card').boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual(card.y + card.height);
    // Now playing fits too
    await page.getByTestId('net-lab-pill').click();
    await page.getByTestId('calendar-pill').click();
    await calVisible(page);
    await page.waitForTimeout(400);
    const pill = await page.getByTestId('jf-pill').boundingBox();
    expect(pill.x + pill.width).toBeLessThanOrEqual(size.width);
    await page.getByTestId('jf-pill').click();
    await expect(page.getByTestId('jellyfin')).toBeInViewport({ ratio: 0.99 });
    for (const id of ['jf-now', 'jf-today', 'jf-added', 'jf-library', 'jf-back-pill']) {
      const b = await page.getByTestId(id).boundingBox();
      expect(b.y + b.height, id).toBeLessThanOrEqual(size.height);
      expect(b.x + b.width, id).toBeLessThanOrEqual(size.width);
    }
  });
}

test('touch targets are at least 44px', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  const buttons = page.getByTestId('lab').getByRole('button');
  const n = await buttons.count();
  for (let i = 0; i < n; i++) {
    const b = await buttons.nth(i).boundingBox();
    if (!b) continue;
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(43.9);
  }
});

test('lab host chips: tap filters, press and hold recolours', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  const chip = page.getByRole('button', { name: 'nas-01' });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('group')).toHaveCount(1); // only Files runs on nas-01
  await expect(page.getByTestId('color-sheet')).toHaveCount(0);
  const b = await chip.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  const sheet = page.getByTestId('color-sheet');
  await expect(sheet).toContainText('Colour for nas-01');
  await sheet.getByRole('button', { name: 'Use #C2366F' }).click();
  await expect(chip.locator('.cdot')).toHaveCSS('background-color', 'rgb(194, 54, 111)', { timeout: 10_000 });
  await expect(chip).toHaveAttribute('aria-pressed', 'true'); // the hold did not toggle the filter
  // All hosts cannot be recoloured
  const all = page.getByRole('button', { name: 'All hosts' });
  const a = await all.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  await expect(page.getByTestId('color-sheet')).toHaveCount(0);
});

test('without a token the colour picker never opens', async ({ page }) => {
  await open(page, { token: false });
  await page.getByRole('button', { name: 'Ella' }).click();
  await expect(page.getByTestId('color-sheet')).toHaveCount(0);
});

test('a swipe that starts on a button swipes and does not press it', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  await labVisible(page);
  const btn = page.getByRole('button', { name: 'Restart Jellyfin' });
  const b = await btn.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 300, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await calVisible(page);
  await expect(page.getByTestId('svc-jelly').getByRole('button', { name: 'Cancel' })).toHaveCount(0);
});

test('a long service group gets a tall card; with no free cell it shows +N more', async ({ page }) => {
  let extraGroup = false;
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const media = s.lab.services.find((x) => x.id === 'jelly');
    s.lab.services.push(...[1, 2, 3, 4].map((i) => ({ ...media, id: `m${i}`, name: `Media extra ${i}` })));
    s.config.groups = s.config.groups.filter((g) => g !== 'Smart home');
    s.lab.services = s.lab.services.filter((x) => extraGroup || x.group !== 'Smart home');
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  await page.getByTestId('lab-pill').click();
  await labVisible(page);
  const media = page.getByTestId('group').filter({ hasText: 'Media' });
  await expect(media).toHaveClass(/tall/);
  const last = page.getByTestId('svc-m4');
  await expect(last).toBeInViewport({ ratio: 1 });
  const mb = await media.boundingBox();
  const lb = await last.boundingBox();
  expect(lb.y + lb.height).toBeLessThanOrEqual(mb.y + mb.height);
  extraGroup = true;
  await page.reload();
  await page.getByTestId('lab-pill').click();
  const media2 = page.getByTestId('group').filter({ hasText: 'Media' });
  await expect(media2).not.toHaveClass(/tall/);
  await expect(media2).toContainText(/\+\d+ more/);
  await expect(media2).toContainText('Immich'); // the slow one stays visible
});

test('"All day" stays on one line in Today', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
    s.events.unshift({ id: 'ad', person: null, title: 'Dad to have boys', where: '', allDay: true, startDate: day, endDate: '2999-01-01' });
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  const t = page.getByTestId('today').locator('.t', { hasText: 'All day' }).first();
  const box = await t.boundingBox();
  expect(box.height).toBeLessThan(26);
});

// ---- Network page ----
const netVisible = (page) => expect(page.getByTestId('network')).toBeInViewport({ ratio: 0.9 });

test('network page: swipe from lab, DNS path, cards, and back by pill', async ({ page }) => {
  await open(page);
  await swipe(page, -500);
  await labVisible(page);
  await expect(page.getByTestId('attention')).toContainText('2 containers stuck on dead DNS');
  await swipe(page, -500);
  await netVisible(page);
  await expect(page.getByTestId('verdict')).toHaveText('Names resolve normally');
  const path = page.getByTestId('dns-path');
  for (const [id, cap] of [['home', 'asking'], ['pihole', '9 ms'], ['proxy', '21 ms'], ['upstream', 'reached']]) {
    await expect(page.getByTestId(`station-${id}`)).toContainText(cap);
    await expect(page.getByTestId(`station-${id}`)).toHaveAttribute('data-ok', 'true');
  }
  await expect(path).toContainText('Cloudflare');
  await expect(page.getByTestId('pihole-card')).toContainText('48,213');
  await expect(page.getByTestId('pihole-card')).toContainText('21.8% blocked');
  await expect(page.getByTestId('pihole-card')).toContainText('ads.example-tracker.com');
  await expect(page.getByTestId('vpn-card')).toContainText('Up');
  await expect(page.getByTestId('vpn-card')).toContainText('1.5 GB');
  await expect(page.getByTestId('devices-card')).toContainText('4 of 5 online');
  await expect(page.getByTestId('device')).toHaveCount(5);
  await expect(page.getByTestId('device').last()).toContainText(/seen \d+ (h|d) ago/);
  await expect(page.getByTestId('containers')).toContainText('2 containers are stuck on a dead DNS address');
  await page.screenshot({ path: 'test-results/network.png' });
  // one more swipe left stays on the last page (Jellyfin is a takeover, not a page)
  await swipe(page, -500);
  await netVisible(page);
  await page.getByTestId('net-lab-pill').click();
  await labVisible(page);
  await page.getByTestId('network-pill').click();
  await netVisible(page);
});

test('network page: Restart affected asks first, names them, then clears', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  await page.getByTestId('network-pill').click();
  await netVisible(page);
  await page.getByTestId('restart-stuck').click();
  await expect(page.getByTestId('restart-stuck-names')).toContainText('Restarts jellyseerr, radarr');
  await page.screenshot({ path: 'test-results/network-confirm.png' });
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('restart-stuck-names')).toHaveCount(0);
  await page.getByTestId('restart-stuck').click();
  await page.getByTestId('restart-stuck-yes').click();
  await expect(page.getByTestId('containers')).toContainText(/Restarting 2 containers|All 34 containers/);
  await expect(page.getByTestId('containers')).toContainText('All 34 containers can look up names', { timeout: 15_000 });
  await expect(page.getByTestId('restart-stuck')).toHaveCount(0);
});

test('network page: no token, no Restart affected button', async ({ page }) => {
  await open(page, { token: false });
  await page.getByTestId('lab-pill').click();
  await page.getByTestId('network-pill').click();
  await netVisible(page);
  await expect(page.getByTestId('containers')).toContainText('stuck');
  await expect(page.getByTestId('restart-stuck')).toHaveCount(0);
});

test('network page returns to the calendar after the timeout', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  await page.getByTestId('network-pill').click();
  await netVisible(page);
  await page.clock.fastForward(25_000);
  await calVisible(page);
});

test('restart-stuck without the token is refused', async ({ request }) => {
  expect((await request.post('/api/dns/restart-stuck')).status()).toBe(401);
  expect((await request.post('/api/dns/restart-stuck', { headers: { 'x-device-token': 'nope-nope-nope-nope' } })).status()).toBe(401);
});

test('network page: DNS proxy down shows where it breaks; empty and stale cards explain themselves', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const n = s.network;
    n.verdict = { ok: false, text: "DNS proxy isn't answering" };
    n.path[2] = { ...n.path[2], ok: false, ms: null, detail: 'not answering' };
    n.path[3] = { ...n.path[3], ok: null };
    n.pihole = { ...n.pihole, blocking: false };
    n.vpn = { up: false, handshakeAgeS: 4000, rx: 0, tx: 0 };
    n.devices = [];
    n.containers = null;
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  await page.getByTestId('lab-pill').click();
  await expect(page.getByTestId('attention')).toContainText("DNS proxy isn't answering");
  await page.getByTestId('network-pill').click();
  await netVisible(page);
  await expect(page.getByTestId('verdict')).toHaveText("DNS proxy isn't answering");
  await expect(page.getByTestId('station-proxy')).toHaveAttribute('data-ok', 'false');
  await expect(page.getByTestId('station-proxy')).toContainText('not answering');
  await expect(page.getByTestId('station-upstream')).toContainText('unknown');
  await expect(page.getByTestId('pihole-card')).toContainText('Blocking is off');
  await expect(page.getByTestId('vpn-card')).toContainText('Last handshake 1 h ago');
  await expect(page.getByTestId('devices-card')).toContainText('No devices have joined Tailscale yet.');
  await expect(page.getByTestId('containers')).toContainText('no recent result');
  await page.screenshot({ path: 'test-results/network-broken.png' });
});

// ---- Task 231: "Now playing" takeover ----
const jfVisible = (page) => expect(page.getByTestId('jellyfin')).toBeInViewport({ ratio: 0.99 });

async function openJellyfin(page, opts) {
  await open(page, opts);
  await page.getByTestId('jf-pill').click();
  await jfVisible(page);
}

test('now playing: pill on the calendar opens it; who plays what where, how it plays, today and recently added', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('jf-pill')).toContainText('Harbour Lights · Bedroom TV');
  await expect(page.getByTestId('jf-pill')).toContainText('+2');
  await page.getByTestId('jf-pill').click();
  await jfVisible(page);
  await expect(page.getByTestId('jf-headline')).toHaveText('3 playing now');
  await expect(page.getByTestId('jellyfin')).toContainText('1 transcoding · 1 paused');
  const streams = page.getByTestId('jf-stream');
  await expect(streams).toHaveCount(4);
  await expect(streams.first()).toContainText('Harbour Lights');
  await expect(streams.first()).toContainText('S2·E4 · The Lighthouse');
  await expect(streams.first()).toContainText('Bedroom TV · Ella');
  await expect(streams.first().getByTestId('jf-method')).toHaveText('Transcoding');
  await expect(streams.first().getByTestId('jf-how')).toContainText('HDR not supported, subtitles burned in');
  await expect(streams.first().getByTestId('jf-how')).toContainText('QSV hardware');
  await expect(streams.nth(2)).toContainText('The Long Voyage');
  await expect(streams.nth(2).getByTestId('jf-method')).toHaveText('Direct play');
  await expect(streams.nth(2)).toContainText(/1:0\d:\d\d of 2:14:00/);
  await expect(streams.last()).toContainText('Paused · 5:00 of 7:00');
  await expect(page.getByTestId('jf-today')).toContainText('3 videos and 1 song today');
  await expect(page.getByTestId('jf-today')).toContainText('Living Room TV');
  await expect(page.getByTestId('jf-task')).toHaveText('Scan Media Library 42%');
  await expect(page.getByTestId('jf-added-item')).toHaveCount(3);
  await expect(page.getByTestId('jf-added')).toContainText('Northern Skies');
  await expect(page.getByTestId('jf-library')).toHaveText('178 films · 41 shows · 4,336 episodes · 233 albums');
  await expect(page.getByTestId('jellyfin')).toContainText('Jellyfin 10.11.0');
  const imgs = page.locator('[data-testid="jellyfin"] img');
  await expect(imgs.first()).toHaveAttribute('src', /^\/api\/jellyfin\/image\/[0-9a-f]{32}$/);
  await expect.poll(() => imgs.first().evaluate((i) => i.naturalWidth)).toBeGreaterThan(0);
  expect(await page.content()).not.toContain('mockjellyfinkey');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/jellyfin.png' });
  // a swipe on Now playing does not move the pages underneath
  await swipe(page, -500);
  await jfVisible(page);
  await page.getByTestId('jf-back-pill').click();
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
  await calVisible(page);
});

test('now playing takes over by itself after a minute without touches, and Back keeps it away', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('jf-pill')).toBeVisible();
  await page.clock.runFor(30_000);
  await expect(page.getByTestId('jellyfin')).toHaveCount(0); // someone touched it less than a minute ago
  await page.clock.runFor(35_000);
  await jfVisible(page);
  await page.getByTestId('jf-back-pill').click();
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
  await page.clock.runFor(90_000);
  await expect(page.getByTestId('jellyfin')).toHaveCount(0); // same titles still playing: stays closed
});

test('now playing does not take over a screen someone is using', async ({ page }) => {
  await open(page);
  await page.getByTestId('lab-pill').click();
  for (let i = 0; i < 4; i++) {
    await page.clock.runFor(20_000);
    await page.mouse.click(640, 30); // a touch on the header
  }
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
});

test('now playing: position moves between polls; paused does not', async ({ page }) => {
  await openJellyfin(page);
  const film = page.getByTestId('jf-stream').nth(2);
  const paused = page.getByTestId('jf-stream').last();
  const t0 = await film.locator('.time').textContent();
  await page.clock.runFor(5000);
  await expect.poll(() => film.locator('.time').textContent()).not.toBe(t0);
  await expect(paused).toContainText('Paused · 5:00 of 7:00');
});

test('now playing: playback ends -> "Finished", then back to the calendar; a short Jellyfin outage keeps it as it was', async ({ page }) => {
  let mode = 'normal';
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    if (mode === 'ended') Object.assign(s.jellyfin, { streams: [], playing: 0, transcoding: 0 });
    if (mode === 'down') Object.assign(s.jellyfin, { up: false, streams: [], playing: 0, transcoding: 0, idle: [], tasks: null });
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  await page.clock.runFor(65_000);
  await jfVisible(page);
  mode = 'down';
  await expect(page.getByTestId('jf-headline')).toHaveText("Jellyfin isn't answering", { timeout: 10_000 });
  await page.clock.runFor(30_000);
  await jfVisible(page); // a short outage is not "playback ended"
  await page.screenshot({ path: 'test-results/jellyfin-down.png' });
  mode = 'ended';
  await expect(page.getByTestId('jf-headline')).toHaveText('Finished', { timeout: 10_000 });
  await expect(page.getByTestId('jf-sub')).toContainText(/Back to the calendar in \d+ s/);
  await expect(page.getByTestId('jf-empty')).toContainText("Connected: Mum's phone");
  await page.screenshot({ path: 'test-results/jellyfin-finished.png' });
  await page.clock.runFor(61_000);
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
  await calVisible(page);
  await expect(page.getByTestId('jf-pill')).toContainText('Jellyfin · 3 today');
  await page.unrouteAll({ behavior: 'ignoreErrors' }); // a poll may still be in its handler at teardown
});

test('now playing: a long Jellyfin outage closes it once nobody touches the wall', async ({ page }) => {
  let down = false;
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    if (down) Object.assign(s.jellyfin, { up: false, streams: [], playing: 0, transcoding: 0, idle: [], tasks: null });
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  await page.clock.runFor(65_000);
  await jfVisible(page);
  down = true;
  await expect(page.getByTestId('jf-headline')).toHaveText("Jellyfin isn't answering", { timeout: 10_000 });
  await page.clock.runFor(70_000);
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
  await calVisible(page);
  await page.unrouteAll({ behavior: 'ignoreErrors' }); // a poll may still be in its handler at teardown
});

test('now playing: missing posters fall back to icon tiles', async ({ page }) => {
  await page.route('**/api/jellyfin/image/**', (route) => route.fulfill({ status: 404, body: '{}' }));
  await openJellyfin(page);
  await expect(page.locator('[data-testid="jellyfin"] img')).toHaveCount(0);
  await expect(page.getByTestId('jf-stream')).toHaveCount(4);
  await page.unrouteAll({ behavior: 'ignoreErrors' }); // a poll may still be in its handler at teardown
});

test('now playing: a flood of long titles stays inside the screen', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const one = s.jellyfin.streams[0];
    s.jellyfin.streams = Array.from({ length: 12 }, (_, i) => ({ ...one, id: 'x' + i, title: 'A very long title that goes on and on and on '.repeat(3) + i, device: 'Device with a long name ' + i }));
    s.jellyfin.more = 7;
    s.jellyfin.playing = 12;
    s.jellyfin.recent = s.jellyfin.recent.concat(s.jellyfin.recent).map((r, i) => ({ ...r, id: 'r' + i, title: 'Long added title '.repeat(4) }));
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  const pill = await page.getByTestId('jf-pill').boundingBox();
  expect(pill.x + pill.width).toBeLessThanOrEqual(1280);
  await expect(page.getByTestId('jf-pill')).toContainText('+18');
  await page.getByTestId('jf-pill').click();
  await jfVisible(page);
  await expect(page.getByTestId('jellyfin')).toContainText('+15 more not shown');
  await expect(page.getByTestId('jf-stream')).toHaveCount(4);
  await page.waitForTimeout(400);
  const lastStream = await page.getByTestId('jf-stream').last().boundingBox();
  const nowBox = await page.getByTestId('jf-now').boundingBox();
  expect(lastStream.y + lastStream.height).toBeLessThanOrEqual(nowBox.y + nowBox.height);
  const scroll = await page.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
  expect(scroll[0]).toBeLessThanOrEqual(scroll[1]);
  const back = await page.getByTestId('jf-back-pill').boundingBox();
  expect(back.x + back.width).toBeLessThanOrEqual(1280);
  for (const id of ['jf-today', 'jf-added', 'jf-now', 'jf-library']) {
    const b = await page.getByTestId(id).boundingBox();
    expect(b.y + b.height, id).toBeLessThanOrEqual(800);
  }
  const added = await page.getByTestId('jf-added').boundingBox();
  const lastAdded = await page.getByTestId('jf-added-item').last().boundingBox();
  expect(lastAdded.y + lastAdded.height).toBeLessThanOrEqual(added.y + added.height);
  await page.screenshot({ path: 'test-results/jellyfin-flood.png' });
  await page.unrouteAll({ behavior: 'ignoreErrors' }); // a poll may still be in its handler at teardown
});

test('night: no takeover, the screen stays dark', async ({ page }) => {
  await page.clock.install({ time: londonToday('23:30') });
  await page.clock.resume();
  await page.goto('/');
  await expect(page.getByTestId('night')).toBeVisible({ timeout: 15_000 });
  await page.clock.runFor(70_000);
  await expect(page.getByTestId('night')).toBeVisible();
  await expect(page.getByTestId('jellyfin')).toHaveCount(0);
});

test('jellyfin image route only serves posters on the page', async ({ request }) => {
  expect((await request.get('/api/jellyfin/image/b0000000000000000000000000000001')).status()).toBe(200);
  expect((await request.get('/api/jellyfin/image/b00000000000000000000000000000ff')).status()).toBe(404);
  expect((await request.get('/api/jellyfin/image/..%2F..%2FSystem%2FInfo')).status()).toBe(404);
});

// ---- event notes ----
const sheet = (page) => page.getByTestId('event-sheet');

test('notes: Today rows show a one-line preview, day cells a glyph, rows without notes stay as they were', async ({ page }) => {
  await open(page);
  const today = page.getByTestId('today');
  const dentist = today.getByTestId('event-row').filter({ hasText: 'Dentist' });
  await expect(dentist.getByTestId('event-note')).toHaveText('Bring the new NHS form — it is on the fridge.');
  const swim = today.getByTestId('event-row').filter({ hasText: 'Swimming' });
  await expect(swim.getByTestId('event-note')).toHaveText('Stage 4 assessment today.'); // first line only
  await expect(today.getByTestId('event-note')).toHaveCount(2);
  const plain = today.getByTestId('event-row').filter({ hasText: 'Football training' });
  await expect(plain.getByTestId('event-note')).toHaveCount(0);
  // a notes line is one line, cut with an ellipsis, inside the row
  const h = await swim.getByTestId('event-note').evaluate((el) => el.getBoundingClientRect().height);
  expect(h).toBeLessThan(24);
  await expect(page.getByTestId('event-note-glyph')).toHaveCount(1);
  await expect(page.getByTestId('day').nth(3).getByTestId('event-note-glyph')).toHaveCount(1);
  await expect(page.getByTestId('day').nth(3)).toContainText('Dad in London');
  // all five events still fit together with the day note
  await expect(today).not.toContainText(/more/);
  await page.screenshot({ path: 'test-results/notes-calendar.png' });
});

test('notes: tapping an event opens its sheet with the full notes; ✕, outside tap and Escape close it', async ({ page }) => {
  await open(page);
  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Swimming' }).click();
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page)).toContainText('Swimming');
  await expect(sheet(page)).toContainText('Leisure centre');
  await expect(sheet(page)).toContainText('Ella');
  await expect(sheet(page)).toContainText(/Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday/);
  await expect(sheet(page)).toContainText(/ · 15:30–16:30/);
  const notes = page.getByTestId('event-sheet-notes');
  await expect(notes).toContainText('• towel and £1 for the locker');
  await expect(notes).toContainText('Timetable: https://example.com/swim');
  expect(await notes.evaluate((el) => el.innerText.split('\n').length)).toBeGreaterThanOrEqual(8); // line breaks kept
  await expect(sheet(page).locator('a')).toHaveCount(0); // URLs are text on a kiosk
  await page.screenshot({ path: 'test-results/notes-sheet.png' });
  await page.getByTestId('event-sheet-close').click();
  await expect(sheet(page)).toHaveCount(0);

  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Dentist' }).click();
  await expect(sheet(page)).toContainText('Bring the new NHS form');
  await page.mouse.click(20, 20); // outside the sheet
  await expect(sheet(page)).toHaveCount(0);
  await calVisible(page); // the outside tap did not move the pages

  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Dentist' }).click();
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
});

test('notes: an event without notes and an all-day event open a sheet too', async ({ page }) => {
  await open(page);
  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Football training' }).click();
  await expect(sheet(page)).toContainText('Football training');
  await expect(page.getByTestId('event-sheet-notes')).toHaveCount(0);
  await page.getByTestId('event-sheet-close').click();
  await page.getByTestId('day').nth(3).getByTestId('event-row').filter({ hasText: 'Dad in London' }).click();
  await expect(sheet(page)).toContainText('All day');
  await expect(page.getByTestId('event-sheet-notes')).toContainText('Train 07:12');
});

test('notes: the sheet closes after 30 s without touches, scrolling the notes keeps it open', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const res = await route.fetch();
    const s = await res.json();
    const swim = s.events.find((e) => e.title === 'Swimming');
    swim.notes = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of a long note`).join('\n');
    await route.fulfill({ response: res, json: s });
  });
  await open(page);
  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Swimming' }).click();
  const notes = page.getByTestId('event-sheet-notes');
  await expect(notes).toContainText('Line 1 of');
  // a long note scrolls inside the sheet, the sheet stays on the screen
  const box = await sheet(page).boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(800);
  expect(await notes.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await page.clock.fastForward(20_000);
  await notes.evaluate((el) => (el.scrollTop = 400));
  await page.clock.fastForward(20_000); // 40 s after the tap, 20 s after the scroll
  await expect(sheet(page)).toBeVisible();
  await page.clock.fastForward(12_000);
  await expect(sheet(page)).toHaveCount(0);
});

test('notes: a swipe that starts on an event row swipes and opens no sheet', async ({ page }) => {
  await open(page);
  const row = await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Swimming' }).boundingBox();
  await page.mouse.move(row.x + 100, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x - 200, row.y + row.height / 2, { steps: 5 });
  await page.mouse.move(row.x - 500, row.y + row.height / 2, { steps: 5 });
  await page.mouse.up();
  await labVisible(page);
  await expect(sheet(page)).toHaveCount(0);
});

test('notes: sheet fits 1280x736 and the night page shows no notes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 736 });
  await open(page);
  const today = page.getByTestId('today');
  const tb = await today.boundingBox();
  const rows = today.getByTestId('event-row');
  const last = await rows.last().boundingBox();
  expect(last.y + last.height).toBeLessThanOrEqual(tb.y + tb.height); // no clipped row
  await rows.filter({ hasText: 'Swimming' }).click();
  const b = await sheet(page).boundingBox();
  expect(b.y + b.height).toBeLessThanOrEqual(736);
  expect(b.x + b.width).toBeLessThanOrEqual(1280);
});

test('notes: none on the night page, and an open sheet is gone after the night', async ({ page }) => {
  await page.clock.install({ time: londonToday('22:28') });
  await page.clock.resume();
  await page.goto(`/?token=${TOKEN}`);
  await expect(page.getByTestId('calendar')).toBeVisible();
  await page.getByTestId('day').nth(3).getByTestId('event-row').first().click();
  await expect(sheet(page)).toBeVisible();
  await page.clock.fastForward('05:00'); // into the night window, no touches
  await expect(page.getByTestId('night')).toBeVisible();
  await expect(page.getByTestId('event-note')).toHaveCount(0);
  await expect(page.getByTestId('event-note-glyph')).toHaveCount(0);
  await page.mouse.click(640, 400); // wake tap (the night button goes away under the finger)
  await expect(page.getByTestId('calendar')).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test('notes: a swipe that starts on the sheet backdrop moves the pages and the sheet does not come back', async ({ page }) => {
  await open(page);
  await page.getByTestId('today').getByTestId('event-row').filter({ hasText: 'Dentist' }).click();
  await expect(sheet(page)).toBeVisible();
  await page.mouse.move(1200, 200);
  await page.mouse.down();
  await page.mouse.move(900, 200, { steps: 5 });
  await page.mouse.move(600, 200, { steps: 5 });
  await page.mouse.up();
  await labVisible(page);
  await expect(sheet(page)).toHaveCount(0);
  await page.waitForTimeout(500); // taps in the 400 ms after a swipe are swallowed on purpose
  await page.getByTestId('calendar-pill').click();
  await calVisible(page);
  await expect(sheet(page)).toHaveCount(0);
});

test('notes: day-cell rows are a finger tall and do not overlap', async ({ page }) => {
  await open(page);
  const rows = page.getByTestId('day').first().getByTestId('event-row');
  const boxes = [];
  for (let i = 0; i < (await rows.count()); i++) boxes.push(await rows.nth(i).boundingBox());
  for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(28);
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].y).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 0.5);
});
