<script>
  import Icon from './Icon.svelte';
  import Chips from './Chips.svelte';
  import { agoText, dayKey, eventsOn, groupsView, isIssue, layoutGroups, issueDetail, issueTitle, labStatus, otherWarnings, serviceMeta, INK } from './logic.js';

  let { data, now, host, pending, canRestart, onhost, oncalendar, onrestart, onedit = () => {}, pages = 2, onnetwork = null } = $props();
  const canEdit = $derived(canRestart);

  let confirm = $state(null);
  let confirmTimer;

  const tz = $derived(data.config.timezone);
  const lab = $derived(labStatus(data));
  const services = $derived(data.lab.services.map((s) => (pending[s.id] && s.status !== 'restarting' ? { ...s, status: 'restarting' } : s)));
  const issues = $derived(services.filter(isIssue));
  const others = $derived(otherWarnings(data));
  const groups = $derived(layoutGroups(groupsView(services, data.config.groups, host)));
  const hosts = $derived(data.lab.hosts.filter((h) => host === 'all' || h.id === host));
  const todayCount = $derived(eventsOn(data.events, dayKey(now, tz), tz, 'all').length);
  const chips = $derived([{ id: 'all', name: 'All hosts', color: '#5E5A53', fixed: true }, ...data.config.hosts]);

  function ask(id) {
    confirm = id;
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(() => (confirm = null), 8000);
  }
  function cancel() {
    confirm = null;
    clearTimeout(confirmTimer);
  }
  function go(id) {
    cancel();
    onrestart(id);
  }
</script>

<div class="screen" data-testid="lab">
  <header>
    <div class="left">
      <h1 class="big" data-testid="healthy">{lab.healthy}<span class="of">/{lab.total}</span></h1>
      <div class="col">
        <span class="h2">Services healthy</span>
        <span class="sub">{agoText(data.lab.checkedAt, now)}</span>
      </div>
    </div>
    <div class="right">
      {#if data.lab.uptime30d != null}
        <div class="col end">
          <span class="num">{data.lab.uptime30d}%</span>
          <span class="small">Uptime · last 30 days</span>
        </div>
      {/if}
      <button class="pill" data-testid="calendar-pill" onclick={oncalendar}>
        <Icon name="chevron-left" size={18} stroke={2} />
        Calendar · {todayCount} today
      </button>
      {#if onnetwork}
        <button class="pill" data-testid="network-pill" onclick={onnetwork}>
          Network
          <Icon name="chevron-right" size={18} stroke={2} />
        </button>
      {/if}
    </div>
  </header>

  <main>
    <section class="card attention" data-testid="attention">
      <div class="head">
        <h2>Needs attention</h2>
        <span class="small">{issues.length + others.length === 0 ? 'Nothing' : `${issues.length + others.length} issue${issues.length + others.length === 1 ? '' : 's'}`}</span>
      </div>
      <div class="issues">
        {#each issues as s (s.id)}
          <div class="issue" data-testid="issue">
            <div class="ihead">
              <span class="ibadge" style="background:{s.status === 'restarting' ? INK.restarting : INK.warning}"><Icon name={s.status === 'restarting' ? 'restart' : 'warning'} size={20} color="#FFFFFF" stroke={2} /></span>
              <div class="col">
                <span class="ititle">{issueTitle(s)}</span>
                <span class="idetail">{issueDetail(s, tz)}</span>
              </div>
            </div>
            {#if s.status === 'restarting'}
              <div class="restarting">Restarting…</div>
            {:else if s.restartable && canRestart}
              {#if confirm === s.id}
                <div class="pair">
                  <button class="btn light" onclick={cancel}>Cancel</button>
                  <button class="btn danger" onclick={() => go(s.id)}>Yes, restart</button>
                </div>
              {:else}
                <button class="btn dark" onclick={() => ask(s.id)}>Restart {s.name}</button>
              {/if}
            {/if}
          </div>
        {/each}
        {#each others as o (o.id)}
          <div class="issue" data-testid="warning">
            <div class="ihead">
              <span class="ibadge" style="background:{INK.warning}"><Icon name="warning" size={20} color="#FFFFFF" stroke={2} /></span>
              <div class="col">
                <span class="ititle">{o.title}</span>
                <span class="idetail">{o.detail}</span>
              </div>
            </div>
          </div>
        {/each}
        {#if !issues.length && !others.length}
          <div class="allgood">Everything is running normally.</div>
        {/if}
      </div>

      <h3>Hosts</h3>
      {#each hosts as h (h.id)}
        <div class="host">
          <div class="col grow">
            <span class="hname">{h.name}</span>
            <span class="small">{h.kind}</span>
          </div>
          {#each h.stats as st (st.label)}
            <div class="stat">
              <span class="sval" style="color:{st.warn ? '#A0610A' : 'var(--ink)'}">{st.value}</span>
              <span class="slabel">{st.label}</span>
            </div>
          {/each}
        </div>
      {/each}
    </section>

    <section class="grid">
      {#each groups as g (g.name)}
        <div class="card group" class:tall={g.span === 2} data-testid="group">
          <div class="ghead">
            <span class="gname">{g.name}</span>
            <span class="gstatus" style="color:{g.status.ink}">{g.status.text}</span>
          </div>
          {#each g.shown as s (s.id)}
            {@const meta = serviceMeta(s)}
            <div class="svc" data-testid="svc-{s.id}">
              {#if confirm === s.id && s.status !== 'restarting'}
                <button class="btn dark confirm" onclick={() => go(s.id)}>Restart {s.name}</button>
                <button class="round grey" aria-label="Cancel" onclick={cancel}><Icon name="close" size={16} stroke={2.2} /></button>
              {:else}
                <span class="sdot" style="background:{meta.dot}"></span>
                <span class="sname">{s.name}</span>
                <span class="smeta" style="color:{meta.ink}">{meta.text}</span>
                {#if s.restartable && canRestart && s.status !== 'restarting'}
                  <button class="round" aria-label="Restart {s.name}" onclick={() => ask(s.id)}><Icon name="restart" size={18} stroke={2} /></button>
                {:else}
                  <span class="spacer"></span>
                {/if}
              {/if}
            </div>
          {/each}
          {#if g.more}<div class="gmore">+{g.more} more</div>{/if}
        </div>
      {/each}
    </section>
  </main>

  <footer>
    <Chips {chips} selected={host} onselect={onhost} {canEdit} onedit={(chip) => onedit('host', chip)} />
    <div class="dots" aria-label="Page 2 of {pages}">{#each Array(pages) as _, i}<span class:wide={i === 1}></span>{/each}</div>
  </footer>
</div>

<style>
  .screen {
    height: 100%;
    padding: 28px 32px 24px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
  }
  .left {
    display: flex;
    align-items: baseline;
    gap: 20px;
  }
  .big {
    font-family: var(--display);
    font-size: 84px;
    line-height: 0.9;
    font-weight: 600;
    letter-spacing: -2px;
  }
  .of {
    color: var(--muted);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .col.end {
    align-items: flex-end;
  }
  .grow {
    flex: 1;
  }
  .h2 {
    font-size: 22px;
    font-weight: 600;
  }
  .sub {
    font-size: 18px;
    color: var(--ink-2);
  }
  .right {
    display: flex;
    align-items: center;
    gap: 24px;
  }
  .num {
    font-family: var(--display);
    font-size: 30px;
    font-weight: 600;
    line-height: 1;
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
  }
  main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 380px minmax(0, 1fr);
    gap: 20px;
  }
  .card {
    background: var(--card);
    box-shadow: var(--shadow);
    min-height: 0;
  }
  .attention {
    border-radius: 24px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow: hidden;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  h2 {
    font-size: 24px;
    font-weight: 700;
  }
  .issues {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
    overflow-y: auto;
    flex: 0 1 auto;
  }
  .issue {
    padding: 16px;
    border-radius: 16px;
    background: #fbf0e0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    flex: none;
  }
  .ihead {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .ibadge {
    width: 40px;
    height: 40px;
    border-radius: 20px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }
  .ititle {
    font-size: 17px;
    font-weight: 600;
  }
  .idetail {
    font-size: 13px;
    color: #6b4a12;
  }
  .allgood {
    padding: 16px;
    border-radius: 16px;
    background: #e8f5ef;
    color: #1a7a52;
    font-size: 15px;
    font-weight: 600;
  }
  .btn {
    height: 48px;
    border: 0;
    border-radius: 14px;
    font-weight: 600;
    font-size: 15px;
  }
  .dark {
    background: var(--ink);
    color: #fff;
  }
  .light {
    background: #fff;
    flex: 1;
  }
  .danger {
    background: #b5340f;
    color: #fff;
    flex: 1.4;
  }
  .pair {
    display: flex;
    gap: 8px;
  }
  .restarting {
    height: 48px;
    border-radius: 14px;
    background: #fff;
    color: #2a46a0;
    font-size: 15px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  h3 {
    margin-top: 8px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.6px;
    text-transform: uppercase;
    color: var(--ink-2);
  }
  .host {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 14px;
    border-radius: 16px;
    background: var(--bg);
    flex: none;
  }
  .hname {
    font-size: 16px;
    font-weight: 600;
  }
  .stat {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    width: 44px;
  }
  .sval {
    font-family: var(--display);
    font-size: 16px;
    font-weight: 600;
  }
  .slabel {
    font-size: 11px;
    color: var(--ink-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: repeat(2, minmax(0, 1fr));
    grid-auto-flow: dense;
    gap: 16px;
    min-height: 0;
  }
  .group {
    border-radius: 20px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow: hidden;
  }
  .group.tall {
    grid-row: span 2;
  }
  .gmore {
    font-size: 13px;
    color: var(--ink-2);
    padding-left: 18px;
  }
  .ghead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 4px;
  }
  .gname {
    font-size: 17px;
    font-weight: 700;
  }
  .gstatus {
    font-size: 14px;
  }
  .svc {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
  }
  .sdot {
    width: 10px;
    height: 10px;
    border-radius: 5px;
    flex: none;
  }
  .sname {
    flex: 1;
    min-width: 0;
    font-size: 15px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .smeta {
    font-size: 13px;
    white-space: nowrap;
  }
  .round {
    width: 44px;
    height: 44px;
    flex: none;
    border: 0;
    border-radius: 22px;
    background: transparent;
    color: #8c877e;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .round.grey {
    background: var(--bg);
    color: var(--ink);
  }
  .spacer {
    width: 44px;
    flex: none;
  }
  .confirm {
    flex: 1;
    min-width: 0;
    height: 44px;
    font-size: 14px;
    padding: 0 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .dots {
    display: flex;
    align-items: center;
    gap: 8px;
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
