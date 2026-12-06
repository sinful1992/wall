<script>
  import Icon from './Icon.svelte';
  import Chips from './Chips.svelte';
  import { NOTED_ROW, addDays, todayRows, clock, dayKey, dayLabel, eventsOn, fitList, labStatus, noteLine, personOf, timeLabel, tint } from './logic.js';

  let { data, now, onlab, canEdit = false, onedit = () => {}, pages = 2, nowplaying = null, onnowplaying = () => {}, onevent = () => {} } = $props();

  const tz = $derived(data.config.timezone);
  const today = $derived(dayKey(now, tz));
  const label = $derived(dayLabel(today));
  const lab = $derived(labStatus(data));
  let todayPx = $state(0);
  const todayAll = $derived(eventsOn(data.events, today, tz));
  const note = $derived(data.notes.find((n) => n.date === today));
  const todayFit = $derived(
    fitList(todayAll, todayRows(todayPx, Boolean(note)), (e) => !e.allDay && Date.parse(e.end) < now.getTime(), (e) => (noteLine(e.notes) ? NOTED_ROW : 1))
  );
  const days = $derived(
    Array.from({ length: 6 }, (_, i) => {
      const key = addDays(today, i + 1);
      return { key, label: dayLabel(key), fit: fitList(eventsOn(data.events, key, tz), 6) };
    })
  );
  const chips = $derived([{ id: 'all', name: data.config.everyone.name, color: data.config.everyone.color }, ...data.config.people]);
  const w = $derived(data.weather);
</script>

<div class="screen" data-testid="calendar">
  <header>
    <div class="left">
      <h1 class="clock" data-testid="clock">{clock(now, tz)}</h1>
      <div class="date">
        <span class="weekday">{label.weekday}</span>
        <span class="sub">{label.date}</span>
      </div>
    </div>
    <div class="right">
      {#if w}
        <div class="weather" data-testid="weather">
          <Icon name={w.icon} size={40} color="#3A5BC7" />
          <div class="col">
            <span class="temp">{w.temp}°</span>
            <span class="small">{w.condition} · H {w.high}° L {w.low}°</span>
          </div>
        </div>
      {/if}
      {#if nowplaying}
        <button class="pill np" class:live={nowplaying.live} data-testid="jf-pill" onclick={onnowplaying}>
          <Icon name={nowplaying.live ? 'play' : 'film'} size={18} stroke={2} color={nowplaying.live ? '#1E9E6A' : 'currentColor'} />
          <span class="nptext">{nowplaying.text}</span>
          {#if nowplaying.extra}<span class="npextra">{nowplaying.extra}</span>{/if}
        </button>
      {/if}
      <button class="pill" data-testid="lab-pill" onclick={onlab}>
        <span class="dot" style="background:{lab.dot}"></span>
        Home lab · {lab.pill}
        <Icon name="chevron-right" size={18} stroke={2} />
      </button>
    </div>
  </header>

  <main>
    <section class="card today" data-testid="today" bind:clientHeight={todayPx}>
      <div class="head">
        <h2>Today</h2>
        <span class="small">{todayAll.length} event{todayAll.length === 1 ? '' : 's'}</span>
      </div>
      {#each todayFit.shown as ev (ev.id)}
        {@const p = personOf(data.config, ev.person)}
        {@const line = noteLine(ev.notes)}
        <div class="ev" role="button" tabindex="0" data-testid="event-row" onclick={() => onevent(ev)} onkeydown={(k) => k.key === 'Enter' && onevent(ev)} class:past={!ev.allDay && Date.parse(ev.end) < now.getTime()} class:now={!ev.allDay && Date.parse(ev.start) <= now.getTime() && now.getTime() < Date.parse(ev.end)} style="background:{tint(p.color)}; --ring:{p.color}">
          <div class="t" class:allday={timeLabel(ev, today, tz) === 'All day'}>{timeLabel(ev, today, tz)}</div>
          <div class="what">
            <span class="title">{ev.title}</span>
            {#if ev.where}<span class="where">{ev.where}</span>{/if}
            {#if line}
              <span class="nline" data-testid="event-note"><Icon name="note" size={15} stroke={1.8} color="#5E5A53" /><span class="ntext">{line}</span></span>
            {/if}
          </div>
          <span class="badge" style="background:{p.color}">{p.initial}</span>
        </div>
      {:else}
        <div class="empty">Nothing on today</div>
      {/each}
      {#if todayFit.more}
        <div class="more">+{todayFit.more} more</div>
      {/if}
      {#if note}
        <div class="note" data-testid="note">
          <Icon name="list" size={22} color="#5E5A53" stroke={1.8} />
          <span><b>{note.label}</b> {note.text}</span>
        </div>
      {/if}
    </section>

    <section class="grid">
      {#each days as d (d.key)}
        <div class="card day" data-testid="day">
          <div class="dhead">
            <span class="dname">{d.label.short}</span>
            <span class="small">{d.label.shortDate}</span>
          </div>
          {#each d.fit.shown as e (e.id)}
            <div class="row" role="button" tabindex="0" data-testid="event-row" onclick={() => onevent(e)} onkeydown={(k) => k.key === 'Enter' && onevent(e)}>
              <span class="pdot" style="background:{personOf(data.config, e.person).color}"></span>
              <span class="rt">{timeLabel(e, d.key, tz)}</span>
              <span class="rtitle">{e.title}</span>
              {#if noteLine(e.notes)}<span class="nglyph" data-testid="event-note-glyph" aria-label="has notes"><Icon name="note" size={15} stroke={1.8} color="#8A857C" /></span>{/if}
            </div>
          {/each}
          {#if d.fit.more}<div class="rmore">+{d.fit.more} more</div>{/if}
        </div>
      {/each}
    </section>
  </main>

  <footer>
    <Chips {chips} mode="legend" {canEdit} onedit={(chip) => onedit('person', chip)} />
    <div class="dots" aria-label="Page 1 of {pages}">{#each Array(pages) as _, i}<span class:wide={i === 0}></span>{/each}</div>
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
  .clock {
    font-family: var(--display);
    font-size: 84px;
    line-height: 0.9;
    font-weight: 600;
    letter-spacing: -2px;
  }
  .date,
  .col {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .weekday {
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
  .weather {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .temp {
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
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 5px;
  }
  main {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 400px minmax(0, 1fr);
    gap: 20px;
  }
  .card {
    background: var(--card);
    box-shadow: var(--shadow);
    min-height: 0;
    overflow: hidden;
  }
  .today {
    border-radius: 24px;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 14px;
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
  .ev {
    display: flex;
    gap: 14px;
    align-items: center;
    padding: 12px 14px;
    border-radius: 16px;
    flex: none;
  }
  .ev.now {
    box-shadow: inset 0 0 0 2px var(--ring);
  }
  .ev.past {
    opacity: 0.45;
  }
  .t {
    width: 58px;
    flex: none;
    font-family: var(--display);
    font-size: 18px;
    font-weight: 600;
  }
  .t.allday {
    font-size: 14px;
    white-space: nowrap;
  }
  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .title,
  .where,
  .rtitle {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ev,
  .row {
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .ev:active,
  .row:active {
    filter: brightness(0.96);
  }
  .nline {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin-top: 2px;
    font-size: 13px;
    color: var(--ink-2);
  }
  .nline :global(svg) {
    flex: none;
  }
  .ntext {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-style: italic;
  }
  .nglyph {
    flex: none;
    display: flex;
    margin-left: -4px;
  }
  .title {
    font-size: 17px;
    font-weight: 600;
  }
  .where {
    font-size: 13px;
    color: var(--ink-2);
  }
  .badge {
    width: 34px;
    height: 34px;
    flex: none;
    border-radius: 17px;
    color: #fff;
    font-size: 13px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .empty,
  .more {
    font-size: 15px;
    color: var(--ink-2);
    padding: 4px 14px;
  }
  .note {
    margin-top: auto;
    padding: 14px;
    border-radius: 16px;
    background: var(--bg);
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 15px;
    color: #3d3a35;
    flex: none;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    grid-template-rows: repeat(2, minmax(0, 1fr));
    gap: 16px;
    min-height: 0;
  }
  .day {
    border-radius: 20px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .dhead {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }
  .dname {
    font-size: 17px;
    font-weight: 700;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    /* a taller hit area for a finger, same spacing: it reaches halfway into the 10 px gaps */
    padding: 5px 0;
    margin: -5px 0;
  }
  .pdot {
    width: 10px;
    height: 10px;
    border-radius: 5px;
    flex: none;
  }
  .rt {
    font-size: 13px;
    color: var(--ink-2);
    width: 46px;
    flex: none;
  }
  .rtitle {
    font-size: 15px;
  }
  .rmore {
    font-size: 13px;
    color: var(--ink-2);
    padding-left: 20px;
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
  .np {
    max-width: 330px;
  }
  .nptext {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }
  .npextra {
    color: var(--ink-2);
    flex: none;
  }
</style>
