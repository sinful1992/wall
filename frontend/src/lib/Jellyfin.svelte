<script>
  import Icon from './Icon.svelte';
  import { jellyfinView, agoText, INK } from './logic.js';

  let { data, now, receivedAt = null, endsIn = null, onback } = $props();

  const v = $derived(jellyfinView(data.jellyfin, now, receivedAt));
  const ink = $derived(v.tone === 'warn' ? INK.warningText : v.tone === 'muted' ? 'var(--ink-2)' : 'var(--ink)');
  // a poster that fails to load is hidden, so the card falls back to its icon tile
  let broken = $state({});
  const img = (id) => (id && !broken[id] ? `/api/jellyfin/image/${id}` : null);
</script>

<div class="screen" data-testid="jellyfin">
  <header>
    <div class="col">
      <h1 class="headline" data-testid="jf-headline" style="color:{ink}">{endsIn != null ? 'Finished' : v.headline}</h1>
      <span class="sub" data-testid="jf-sub">{endsIn != null ? `Back to the calendar in ${endsIn} s` : [v.sub, agoText(data.jellyfin.checkedAt, now)].filter(Boolean).join(' · ')}</span>
    </div>
    <button class="pill" data-testid="jf-back-pill" onclick={onback}>
      <Icon name="chevron-left" size={18} stroke={2} />
      Back
    </button>
  </header>

  <main>
    <section class="now" data-testid="jf-now" aria-label="Playing now">
      {#if v.streams.length}
        <ul class="streams" class:dense={v.streams.length > 3}>
          {#each v.streams as s (s.id)}
            <li class="card stream" class:paused={s.paused} data-testid="jf-stream" data-method={s.method?.label ?? ''}>
              <div class="poster" class:square={s.kind === 'audio'}>
                {#if img(s.poster)}
                  <img src={img(s.poster)} alt="" onerror={() => (broken = { ...broken, [s.poster]: true })} />
                {:else}
                  <Icon name={s.kind === 'audio' ? 'music' : 'film'} size={30} color="#8C877E" />
                {/if}
              </div>
              <div class="info">
                <div class="toprow">
                  <span class="title ellipsis" data-testid="jf-title">{s.title}</span>
                  {#if s.method}
                    <span class="method" style="color:{s.method.ink};background:{s.method.bg}" data-testid="jf-method">{s.method.label}</span>
                  {/if}
                </div>
                {#if s.subtitle}<span class="subtitle ellipsis">{s.subtitle}</span>{/if}
                <span class="who ellipsis" data-testid="jf-who">
                  <Icon name={s.paused ? 'pause' : 'play'} size={15} stroke={2.2} color={s.paused ? '#8C877E' : INK.healthy} />
                  {s.who}
                </span>
                {#if s.pct != null}
                  <div class="progress" role="img" aria-label="{Math.round(s.pct)}% watched"><span style="width:{s.pct}%"></span></div>
                {/if}
                <div class="meta">
                  <span class="time">{s.paused ? `Paused · ${s.time}` : s.time}</span>
                  {#if s.left}<span class="left">{s.left}</span>{/if}
                </div>
                {#if s.how}<span class="how ellipsis" data-testid="jf-how">{s.how}</span>{/if}
                {#if s.quality}<span class="quality ellipsis">{s.quality}</span>{/if}
              </div>
            </li>
          {/each}
        </ul>
      {:else}
        <div class="card empty-now" data-testid="jf-empty">
          <Icon name="film" size={44} color="#C9C4BA" />
          <span class="emptytitle">{data.jellyfin.up === false ? 'Cannot see what is playing' : 'Nothing is playing'}</span>
          {#if v.idle.length}
            <span class="small">Connected: {v.idle.map((d) => d.device).join(', ')}</span>
          {/if}
          {#if v.today?.recent?.[0]}
            <span class="small">Last played: {v.today.recent[0].title} on {v.today.recent[0].device}, {v.today.recent[0].ago}</span>
          {/if}
        </div>
      {/if}
    </section>

    <aside>
      <section class="card today" data-testid="jf-today">
        <div class="chead">
          <h2>Today</h2>
          {#if v.tasks.length}<span class="tag" data-testid="jf-task">{v.tasks[0]}</span>{/if}
        </div>
        {#if v.today}
          <span class="big">{v.today.text}</span>
          <span class="small">{v.today.week}</span>
          {#if v.today.devices.length}
            <ul class="devices">
              {#each v.today.devices.slice(0, 3) as d (d.device)}
                <li><span class="ellipsis">{d.device}</span><span class="count">{d.plays}</span></li>
              {/each}
            </ul>
          {/if}
          {#if v.today.recent.length}
            <ul class="plays" data-testid="jf-plays">
              {#each v.today.recent.slice(0, 3) as p, i (i)}
                <li>
                  <Icon name={p.kind === 'audio' ? 'music' : 'film'} size={15} color="#8C877E" />
                  <span class="ellipsis grow">{p.title}</span>
                  <span class="small nowrap">{p.ago}</span>
                </li>
              {/each}
            </ul>
          {/if}
        {:else}
          <p class="small">No numbers from Jellyfin yet.</p>
        {/if}
      </section>

      <section class="card added" data-testid="jf-added">
        <div class="chead">
          <h2>Recently added</h2>
        </div>
        {#if v.recent.length}
          <ul class="shelf">
            {#each v.recent.slice(0, 4) as r (r.id)}
              <li data-testid="jf-added-item">
                <div class="mini" class:square={r.kind === 'audio'}>
                  {#if img(r.poster)}
                    <img src={img(r.poster)} alt="" onerror={() => (broken = { ...broken, [r.poster]: true })} />
                  {:else}
                    <Icon name={r.kind === 'audio' ? 'music' : 'film'} size={22} color="#8C877E" />
                  {/if}
                </div>
                <span class="mtitle">{r.title}</span>
                <span class="small ellipsis">{r.subtitle ?? r.ago}</span>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="small">Nothing new.</p>
        {/if}
      </section>
    </aside>
  </main>

  <footer>
    <span class="small live"><span class="livedot"></span>Now playing on Jellyfin</span>
    <span class="small foot ellipsis">
      {#if v.library}<span data-testid="jf-library">{v.library.join(' · ')}</span>{/if}{#if v.library && v.server}{' · '}{/if}{v.server}
    </span>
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
  .headline {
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
  .nowrap {
    white-space: nowrap;
  }
  .grow {
    flex: 1;
  }
  .ellipsis {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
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
  }
  main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 16px;
  }
  .now {
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .streams {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-height: 0;
    overflow: hidden;
  }
  .stream {
    display: flex;
    gap: 18px;
    padding: 16px 20px 16px 16px;
    flex: none;
  }
  .stream.paused {
    opacity: 0.72;
  }
  .poster {
    width: 96px;
    height: 144px;
    border-radius: 12px;
    background: var(--bg);
    flex: none;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .poster.square {
    height: 96px;
  }
  .dense .poster {
    width: 64px;
    height: 96px;
  }
  .dense .poster.square {
    height: 64px;
  }
  .dense .quality,
  .dense .subtitle {
    display: none;
  }
  .dense .stream {
    padding: 12px 18px 12px 12px;
  }
  .dense .title {
    font-size: 24px;
  }
  .dense .info {
    gap: 2px;
  }
  .dense .progress {
    margin-top: 4px;
  }
  .poster img,
  .mini img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .toprow {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .title {
    font-family: var(--display);
    font-size: 28px;
    font-weight: 600;
    line-height: 1.15;
    flex: 1;
  }
  .method {
    font-size: 14px;
    font-weight: 700;
    padding: 5px 12px;
    border-radius: 999px;
    flex: none;
  }
  .subtitle {
    font-size: 17px;
    color: var(--ink-2);
  }
  .who {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 17px;
    font-weight: 600;
  }
  .progress {
    height: 6px;
    border-radius: 3px;
    background: #ebe7df;
    margin-top: 6px;
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    background: var(--ink);
    border-radius: 3px;
  }
  .meta {
    display: flex;
    justify-content: space-between;
    font-size: 14px;
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  .how {
    font-size: 14px;
    font-weight: 600;
    color: #8a5a0b;
  }
  .quality {
    font-size: 13px;
    color: var(--ink-2);
  }
  .empty-now {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    text-align: center;
    padding: 24px;
  }
  .emptytitle {
    font-family: var(--display);
    font-size: 30px;
    font-weight: 600;
  }
  aside {
    min-height: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 16px;
  }
  aside .card {
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow: hidden;
    min-height: 0;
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
    color: #2a46a0;
  }
  .big {
    font-family: var(--display);
    font-size: 26px;
    font-weight: 600;
    line-height: 1.15;
  }
  .devices,
  .plays,
  .shelf {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .devices {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .devices li {
    display: flex;
    gap: 8px;
    align-items: center;
    background: var(--bg);
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 14px;
    max-width: 100%;
  }
  .count {
    font-weight: 700;
  }
  .plays {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
  }
  .plays li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 15px;
  }
  .shelf {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-top: 4px;
  }
  .shelf li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .mini {
    width: 100%;
    aspect-ratio: 2 / 3;
    border-radius: 10px;
    background: var(--bg);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .mini.square {
    aspect-ratio: 1;
  }
  .mtitle {
    font-size: 14px;
    font-weight: 600;
    line-height: 1.2;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    margin-top: 4px;
  }
  .foot {
    margin-left: 16px;
  }
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .live {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }
  .livedot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #1e9e6a;
  }
</style>
