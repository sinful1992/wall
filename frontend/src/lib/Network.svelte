<script>
  import Icon from './Icon.svelte';
  import { agoText, networkView, INK } from './logic.js';

  let { data, now, canRestart, busy = false, onlab, onrestartstuck, pages = 3 } = $props();

  const v = $derived(networkView(data.network, now));
  let confirm = $state(false);
  let timer;
  function ask() {
    confirm = true;
    clearTimeout(timer);
    timer = setTimeout(() => (confirm = false), 10000);
  }
  function cancel() {
    confirm = false;
    clearTimeout(timer);
  }
  function go() {
    cancel();
    onrestartstuck();
  }
  const verdictInk = $derived(v.verdict.ok === false ? INK.warningText : v.verdict.ok ? 'var(--ink)' : 'var(--ink-2)');
</script>

<div class="screen" data-testid="network">
  <header>
    <div class="col">
      <h1 class="verdict" data-testid="verdict" style="color:{verdictInk}">{v.verdict.text}</h1>
      <span class="sub">{agoText(data.network.checkedAt, now)}</span>
    </div>
    <button class="pill" data-testid="net-lab-pill" onclick={onlab}>
      <Icon name="chevron-left" size={18} stroke={2} />
      Home lab
    </button>
  </header>

  <section class="card route" data-testid="dns-path" aria-label="How a name lookup travels">
    <ol class="stations">
      {#each v.path as s, i (s.id)}
        <li class="station" data-testid="station-{s.id}" data-ok={String(s.ok)}>
          {#if i > 0}<span class="line" class:bad={s.lineOk === false} class:unknown={s.lineOk === null}></span>{/if}
          <span class="dot" style="background:{s.dot}">
            {#if s.ok === false}<Icon name="close" size={18} color="#FFFFFF" stroke={2.6} />{/if}
          </span>
          <span class="sname">{s.name}</span>
          <span class="scap" class:warn={s.ok === false}>{s.caption}</span>
        </li>
      {/each}
    </ol>

    {#if v.containers}
      <div class="containers" class:warn={v.containers.warn} data-testid="containers">
        <div class="col grow">
          <span class="ctext">{v.containers.text}</span>
          {#if v.containers.detail}<span class="cdetail">{v.containers.detail}</span>{/if}
        </div>
        {#if v.containers.button && canRestart}
          {#if confirm}
            <button class="btn light" onclick={cancel}>Cancel</button>
            <button class="btn danger" data-testid="restart-stuck-yes" disabled={busy} onclick={go}>Yes, restart {v.containers.restartable.length}</button>
          {:else}
            <button class="btn dark" data-testid="restart-stuck" disabled={busy} onclick={ask}>{v.containers.button}</button>
          {/if}
        {/if}
      </div>
      {#if confirm}
        <div class="confirmnote" data-testid="restart-stuck-names">
          Restarts {v.containers.restartable.join(', ')}. Each is offline for a few seconds.{#if v.containers.skipped.length}
            Not touched: {v.containers.skipped.join(', ')}.{/if}
        </div>
      {/if}
    {:else}
      <div class="containers muted" data-testid="containers">Container DNS check has no recent result</div>
    {/if}
  </section>

  <main>
    <section class="card" class:warncard={v.pihole?.warn} data-testid="pihole-card">
      <div class="chead">
        <h2>Pi-hole</h2>
        {#if v.pihole}<span class="tag" class:tagwarn={v.pihole.warn}>{v.pihole.status}</span>{/if}
      </div>
      {#if v.pihole}
        <div class="figures">
          <div class="col">
            <span class="bignum">{v.pihole.queries}</span>
            <span class="small">lookups today</span>
          </div>
          <div class="col end">
            <span class="bignum">{v.pihole.percentText}</span>
            <span class="small">blocked</span>
          </div>
        </div>
        <div class="bar" role="img" aria-label="{v.pihole.percentText} blocked">
          <span class="blocked" style="width:{v.pihole.blockedPct ?? 0}%"></span>
        </div>
        <div class="row">
          <span class="small">{v.pihole.blockedText}</span>
        </div>
        <dl class="bottom">
          {#if v.pihole.top}<dt>Most blocked</dt><dd class="ellipsis">{v.pihole.top}</dd>{/if}
          {#if v.pihole.clients}<dt>Asking</dt><dd>{v.pihole.clients}</dd>{/if}
        </dl>
      {:else}
        <p class="empty">No numbers from Pi-hole in the last 5 min.</p>
      {/if}
    </section>

    <section class="card" class:warncard={v.vpn && !v.vpn.up} data-testid="vpn-card">
      <div class="chead">
        <h2>VPN tunnel</h2>
      </div>
      {#if v.vpn}
        <div class="vstate">
          <span class="vdot" style="background:{v.vpn.up ? INK.healthy : INK.warning}"></span>
          <span class="midnum">{v.vpn.up ? 'Up' : 'Down'}</span>
        </div>
        <p class="detail">{v.vpn.detail}</p>
        <div class="traffic bottom">
          <div class="col">
            <span class="midnum">{v.vpn.down}</span>
            <span class="small">downloaded</span>
          </div>
          <div class="col">
            <span class="midnum">{v.vpn.upload}</span>
            <span class="small">uploaded</span>
          </div>
        </div>
        <p class="small">Traffic since the tunnel last started</p>
      {:else}
        <p class="empty">No word from the VPN in the last 5 min.</p>
      {/if}
    </section>

    <section class="card" data-testid="devices-card">
      <div class="chead">
        <h2>Remote access</h2>
        {#if v.devices?.length}<span class="small">{v.devicesSummary}</span>{/if}
      </div>
      {#if v.devices}
        {#if v.devices.length}
          <ul class="devices">
            {#each v.devices as d (d.name)}
              <li class="device" data-testid="device">
                <span class="ddot" style="background:{d.online ? INK.healthy : '#C9C4BA'}"></span>
                <span class="dname ellipsis">{d.name}</span>
                <span class="dstat" class:off={!d.online}>{d.status}</span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="empty">No devices have joined Tailscale yet.</p>
        {/if}
      {:else}
        <p class="empty">No device list from Tailscale in the last 5 min.</p>
      {/if}
    </section>
  </main>

  <footer>
    <div class="dots" aria-label="Page 3 of {pages}">
      {#each Array(pages) as _, i}<span class:wide={i === 2}></span>{/each}
    </div>
  </footer>
</div>

<style>
  .screen {
    height: 100%;
    padding: 28px 32px 24px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .grow {
    flex: 1;
  }
  .verdict {
    font-family: var(--display);
    font-size: 60px;
    line-height: 1;
    font-weight: 600;
    letter-spacing: -1.5px;
  }
  .sub {
    font-size: 18px;
    color: var(--ink-2);
  }
  .small {
    font-size: 14px;
    color: var(--ink-2);
  }
  .pill {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 52px;
    padding: 0 18px;
    border: 0;
    border-radius: 26px;
    background: var(--card);
    font-size: 15px;
    font-weight: 600;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
    flex: none;
  }
  .card {
    background: var(--card);
    box-shadow: var(--shadow);
    border-radius: 24px;
    min-height: 0;
  }
  .route {
    padding: 26px 28px 18px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    flex: none;
  }
  .stations {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
  }
  .station {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    text-align: center;
  }
  /* the line runs from the previous station's dot centre to this one's */
  .line {
    position: absolute;
    top: 16px;
    right: 50%;
    width: 100%;
    height: 8px;
    border-radius: 4px;
    background: #1e9e6a;
    z-index: 0;
  }
  .line.bad {
    background: #d98a0b;
  }
  .line.unknown {
    background: repeating-linear-gradient(90deg, #c9c4ba 0 10px, transparent 10px 18px);
  }
  .dot {
    position: relative;
    z-index: 1;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 6px solid var(--card);
    box-sizing: content-box;
    margin-top: -6px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .sname {
    font-size: 22px;
    font-weight: 600;
  }
  .scap {
    font-family: var(--display);
    font-size: 19px;
    color: var(--ink-2);
    min-height: 24px;
  }
  .scap.warn {
    color: #8a5a0b;
    font-family: inherit;
    font-weight: 600;
    font-size: 15px;
  }
  .containers {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 12px 12px 18px;
    border-radius: 16px;
    background: #e8f5ef;
    color: #1a7a52;
    min-height: 64px;
  }
  .containers.warn {
    background: #fbf0e0;
    color: #8a5a0b;
  }
  .containers.muted {
    background: var(--bg);
    color: var(--ink-2);
    font-size: 15px;
  }
  .ctext {
    font-size: 17px;
    font-weight: 600;
  }
  .cdetail {
    font-size: 14px;
    color: #6b4a12;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .confirmnote {
    margin-top: -8px;
    padding: 0 18px;
    font-size: 14px;
    color: var(--ink-2);
  }
  .btn {
    height: 48px;
    padding: 0 20px;
    border: 0;
    border-radius: 14px;
    font-weight: 600;
    font-size: 15px;
    flex: none;
  }
  .btn:disabled {
    opacity: 0.5;
  }
  .dark {
    background: var(--ink);
    color: #fff;
  }
  .light {
    background: #fff;
  }
  .danger {
    background: #b5340f;
    color: #fff;
  }
  main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1.15fr 1fr 1fr;
    gap: 16px;
  }
  main .card {
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow: hidden;
  }
  .warncard {
    box-shadow: inset 0 0 0 3px #d98a0b;
  }
  .chead {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  h2 {
    font-size: 22px;
    font-weight: 700;
  }
  .tag {
    font-size: 14px;
    font-weight: 600;
    color: #1a7a52;
  }
  .tag.tagwarn {
    color: #8a5a0b;
  }
  .figures {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    margin-top: 4px;
  }
  .end {
    align-items: flex-end;
  }
  .bottom {
    margin-top: auto !important;
  }
  .vstate {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 4px;
  }
  .vdot {
    width: 18px;
    height: 18px;
    border-radius: 50%;
  }
  .bignum {
    font-family: var(--display);
    font-size: 44px;
    font-weight: 600;
    line-height: 1;
    letter-spacing: -1px;
  }
  .midnum {
    font-family: var(--display);
    font-size: 32px;
    font-weight: 600;
    line-height: 1.1;
  }
  .bar {
    height: 14px;
    border-radius: 7px;
    background: #e8f5ef;
    overflow: hidden;
  }
  .blocked {
    display: block;
    height: 100%;
    background: var(--ink);
    border-radius: 7px;
  }
  .row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 16px;
  }
  dl {
    margin: 4px 0 0;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 4px 12px;
    font-size: 15px;
  }
  dt {
    color: var(--ink-2);
  }
  dd {
    margin: 0;
    font-weight: 600;
  }
  .ellipsis {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .detail {
    margin: 0;
    font-size: 16px;
  }
  .traffic {
    display: flex;
    gap: 28px;
    margin-top: 6px;
  }
  .empty {
    margin: 0;
    font-size: 15px;
    color: var(--ink-2);
  }
  p.small {
    margin: 0;
  }
  .devices {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
    min-height: 0;
  }
  .device {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 34px;
    flex: none;
  }
  .ddot {
    width: 12px;
    height: 12px;
    border-radius: 6px;
    flex: none;
  }
  .dname {
    flex: 1;
    font-size: 16px;
    font-weight: 600;
  }
  .dstat {
    font-size: 14px;
    color: #1a7a52;
    flex: none;
  }
  .dstat.off {
    color: var(--ink-2);
  }
  footer {
    display: flex;
    justify-content: flex-end;
  }
  .dots {
    display: flex;
    gap: 8px;
    align-items: center;
    height: 12px;
  }
  .dots span {
    width: 8px;
    height: 8px;
    border-radius: 4px;
    background: #c9c4ba;
  }
  .dots .wide {
    width: 28px;
    background: var(--ink);
  }
</style>
