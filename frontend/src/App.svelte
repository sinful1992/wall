<script>
  import { onMount } from 'svelte';
  import Calendar from './lib/Calendar.svelte';
  import Lab from './lib/Lab.svelte';
  import Network from './lib/Network.svelte';
  import Jellyfin from './lib/Jellyfin.svelte';
  import Night from './lib/Night.svelte';
  import ColorSheet from './lib/ColorSheet.svelte';
  import EventSheet from './lib/EventSheet.svelte';
  import { isNight, inNightWindow, loadState, pageLayout, takeoverInit, takeoverStep, takeoverOpen, takeoverClose, takeoverEndsIn, nowPlayingPill, requestColor, requestRestart, requestRestartStuck, swipeTarget, takeToken } from './lib/logic.js';

  const store = (() => {
    try {
      return window.localStorage;
    } catch {
      return { getItem: () => null, setItem: () => {} };
    }
  })();

  let data = $state(null);
  let receivedAt = $state(null); // when fresh data last arrived (the Jellyfin page moves progress on from here)
  let stale = $state(false);
  let now = $state(new Date());
  let page = $state(0);
  let host = $state('all');
  let lastTouch = $state(Date.now());
  let wokeAt = $state(null);
  let labSince = $state(null);
  let pending = $state({}); // service id -> true while the POST is in flight or until the server says restarting
  let toast = $state('');
  let editing = $state(null); // { kind, chip } while the colour sheet is open
  let shownEvent = $state(null); // the event whose sheet is open
  const EVENT_SHEET_IDLE_MS = 30_000;
  let token = takeToken(window.location, store, window.history);

  let drag = $state(null);
  let width = $state(window.innerWidth);

  const layout = $derived(pageLayout(data));
  const pages = $derived(layout.count);
  let stuckBusy = $state(false);
  $effect(() => {
    if (page > pages - 1) go(pages - 1); // the Network page went away (config change)
  });
  let jf = $state(takeoverInit()); // the "Now playing" takeover
  const night = $derived(data ? isNight({ now, timeZone: data.config.timezone, night: data.config.night, lastTouch, wokeAt }) : false);

  async function poll() {
    const r = await loadState(fetch, store);
    if (r.state && r.state !== data) {
      data = r.state;
      if (!r.stale) receivedAt = Date.now();
    }
    stale = r.stale;
    if (data) {
      // a pending restart ends once the server reports the service as restarting or checked again
      const next = { ...pending };
      for (const id of Object.keys(next)) {
        const s = data.lab.services.find((x) => x.id === id);
        if (!s || s.status === 'restarting' || next[id] < Date.now() - 120_000) delete next[id];
      }
      pending = next;
    }
  }

  let swallowUntil = 0;
  function touched() {
    lastTouch = Date.now();
    if (night) {
      // the tap that wakes the screen must not also press whatever appears under the finger
      wokeAt = Date.now();
      swallowUntil = Date.now() + 700;
    }
    if (page >= 1) labSince = Date.now();
  }

  function go(p) {
    page = p;
    if (p !== 0) shownEvent = null; // an event sheet never comes back after a trip to the other pages
    labSince = p >= 1 ? Date.now() : null;
  }

  async function restart(id) {
    pending = { ...pending, [id]: Date.now() };
    const r = await requestRestart(fetch, id, token);
    if (!r.ok) {
      const { [id]: _, ...rest } = pending;
      pending = rest;
      toast = r.status === 401 ? 'This tablet has no restart permission (device token).' : `Restart failed: ${r.error}`;
      setTimeout(() => (toast = ''), 6000);
    } else poll();
  }

  async function restartStuck() {
    stuckBusy = true;
    const r = await requestRestartStuck(fetch, token);
    stuckBusy = false;
    if (!r.ok) {
      toast = r.status === 401 ? 'Device token missing or wrong: check it in Setup.' : `Restart failed: ${r.error}`;
      setTimeout(() => (toast = ''), 6000);
    }
    poll();
  }

  async function setColor(kind, chip, color) {
    const r = await requestColor(fetch, { kind: chip.id === 'all' ? 'everyone' : kind, id: chip.id, color }, token);
    if (!r.ok) {
      toast = r.message;
      setTimeout(() => (toast = ''), 6000);
    }
    poll();
  }

  // Swipes may start anywhere, even on a button; a real drag (over 12 px) cancels the button press.
  function down(e) {
    if (e.target.closest('[data-testid=color-sheet], [data-testid=event-sheet]')) return;
    drag = { x: e.clientX, t: performance.now(), dx: 0, id: e.pointerId, moved: false };
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 12) {
      drag.moved = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (drag.moved) drag = { ...drag, dx };
  }
  function up(e) {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    swallowUntil = Date.now() + 400; // no click on whatever the finger lifted over
    const target = swipeTarget(page, d.dx, width, performance.now() - d.t, pages);
    if (target !== page) go(target);
  }

  onMount(() => {
    poll();
    let pollTimer;
    const schedule = () => (pollTimer = setTimeout(async () => (await poll(), schedule()), (data?.lab.checkedAt ? data.config.pollSeconds : 3) * 1000));
    schedule();
    const tick = setInterval(() => {
      now = new Date();
      if (shownEvent && (night || Date.now() - lastTouch > EVENT_SHEET_IDLE_MS)) shownEvent = null;
      if (page >= 1 && labSince && data && Date.now() - labSince > data.config.labReturnSeconds * 1000) go(0);
      if (data) {
        const t = Date.now();
        const nightWindow = inNightWindow(new Date(t), data.config.timezone, data.config.night);
        const next = takeoverStep(jf, data.jellyfin, { now: t, lastTouch, night, nightWindow, returnMs: data.config.labReturnSeconds * 1000 });
        if (jf.open && !next.open) go(0); // playback ended: back to the calendar
        if (JSON.stringify(next) !== JSON.stringify(jf)) jf = next;
      }
    }, 1000);
    const onResize = () => (width = window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(pollTimer);
      clearInterval(tick);
      window.removeEventListener('resize', onResize);
    };
  });

  const offset = $derived(-page * width + (drag?.moved ? Math.max(-width, Math.min(width, drag.dx)) * (page === 0 && drag.dx > 0 ? 0.25 : page === pages - 1 && drag.dx < 0 ? 0.25 : 1) : 0));
</script>

<svelte:window
  onpointerdowncapture={touched}
  onclickcapture={(e) => {
    if (Date.now() < swallowUntil) {
      e.stopPropagation();
      e.preventDefault();
      swallowUntil = 0;
    }
  }}
/>

{#if !data}
  <div class="boot">{stale ? 'Waiting for the home server…' : 'Loading…'}</div>
{:else if night}
  <Night {data} {now} onwake={() => ((wokeAt = Date.now()), (lastTouch = Date.now()), go(0))} />
{:else}
  <div
    class="viewport"
    role="presentation"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
  >
    <div class="track" class:dragging={drag?.moved} style="width:{pages * 100}%; transform: translate3d({offset}px,0,0)">
      <div class="page" aria-hidden={page !== 0} inert={page !== 0}>
        <Calendar {data} {now} {pages} nowplaying={nowPlayingPill(data.jellyfin)} onnowplaying={() => (jf = takeoverOpen(jf, data.jellyfin, Date.now()))} canEdit={Boolean(token)} onedit={(kind, chip) => (editing = { kind, chip })} onevent={(ev) => (shownEvent = ev)} onlab={() => go(1)} />
      </div>
      <div class="page" aria-hidden={page !== 1} inert={page !== 1}>
        <Lab {data} {now} {pages} onnetwork={data.network ? () => go(layout.index('network')) : null} {host} {pending} canRestart={Boolean(token)} onhost={(h) => (host = h)} oncalendar={() => go(0)} onrestart={restart} onedit={(kind, chip) => (editing = { kind, chip })} />
      </div>
      {#if data.network}
        <div class="page" aria-hidden={page !== 2} inert={page !== 2}>
          <Network {data} {now} {pages} canRestart={Boolean(token)} busy={stuckBusy} onlab={() => go(1)} onrestartstuck={restartStuck} />
        </div>
      {/if}
    </div>
    {#if editing}
      <ColorSheet
        chip={editing.chip}
        oncancel={() => (editing = null)}
        onpick={(color) => {
          const { kind, chip } = editing;
          editing = null;
          setColor(kind, chip, color);
        }}
      />
    {/if}
    {#if shownEvent && page === 0}
      <EventSheet event={shownEvent} config={data.config} onclose={() => (shownEvent = null)} onactivity={() => (lastTouch = Date.now())} />
    {/if}
    {#if jf.open && data.jellyfin}
      <!-- Now playing covers the pages; its own touches never swipe the pages underneath -->
      <div class="takeover" role="dialog" aria-label="Now playing" onpointerdown={(e) => e.stopPropagation()} onpointermove={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()}>
        <Jellyfin {data} {now} {receivedAt} endsIn={takeoverEndsIn(jf, data.jellyfin, now.getTime())} onback={() => (jf = takeoverClose(jf, data.jellyfin, Date.now()))} />
      </div>
    {/if}
    {#if stale}
      <div class="stale" role="status">Offline · showing last data</div>
    {/if}
    {#if toast}
      <div class="toast" role="alert">{toast}</div>
    {/if}
  </div>
{/if}

<style>
  .boot {
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    color: var(--ink-2);
  }
  .viewport {
    position: relative;
    height: 100%;
    overflow: hidden;
    overflow: clip; /* hidden still lets a drag auto-scroll the track sideways */
    touch-action: pan-y;
  }
  .track {
    display: flex;
    height: 100%;
    transition: transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .track.dragging {
    transition: none;
  }
  .page {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
  }
  .takeover {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: var(--bg);
    animation: rise 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(24px);
    }
  }
  .stale,
  .toast {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    padding: 10px 18px;
    border-radius: 20px;
    font-size: 15px;
    font-weight: 600;
  }
  .stale {
    top: 10px;
    background: #fbf0e0;
    color: #8a5a0b;
  }
  .toast {
    bottom: 80px;
    background: var(--ink);
    color: #fff;
  }
</style>
