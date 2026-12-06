<script>
  import Icon from './Icon.svelte';
  import { clock, dayKey, dayLabel, nextEvent, nightWarning } from './logic.js';

  let { data, now, onwake } = $props();
  const tz = $derived(data.config.timezone);
  const label = $derived(dayLabel(dayKey(now, tz)));
  const next = $derived(nextEvent(data.events, now, tz));
  const warn = $derived(nightWarning(data));
</script>

<button class="night" data-testid="night" onclick={onwake} aria-label="Wake the dashboard">
  <div class="top">
    <span>{label.weekday} {label.date}</span>
    {#if data.weather}
      <span class="wx"><Icon name={data.weather.icon === 'clear' ? 'night' : data.weather.icon} size={22} color="#8C877E" />{data.weather.temp}° · {data.weather.condition}</span>
    {/if}
  </div>
  <div class="mid">
    <span class="clock">{clock(now, tz)}</span>
    {#if next}<span class="next">Next: <span class="hi">{next.title} at {next.when}</span></span>{/if}
  </div>
  <div class="bottom">
    {#if warn}
      <span class="warn"><span class="wdot"></span>{warn}</span>
    {:else}
      <span class="warn"><span class="wdot ok"></span>Home lab: all up</span>
    {/if}
    <span class="tap">Tap anywhere to wake</span>
  </div>
</button>

<style>
  .night {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    padding: 56px 72px;
    background: #0b0b0c;
    color: #b9b4ab;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    cursor: pointer;
  }
  .top,
  .bottom {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 18px;
    color: #8c877e;
  }
  .wx,
  .warn {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .mid {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }
  .clock {
    font-family: var(--display);
    font-weight: 400;
    font-size: 220px;
    line-height: 0.9;
    letter-spacing: -6px;
    color: #c9c2b6;
  }
  .next {
    font-size: 20px;
    color: #8c877e;
  }
  .hi {
    color: #b9b4ab;
  }
  .warn {
    font-size: 16px;
  }
  .wdot {
    width: 8px;
    height: 8px;
    border-radius: 4px;
    background: #8a6a1e;
  }
  .wdot.ok {
    background: #2c5e47;
  }
  .tap {
    font-size: 15px;
    color: #6f6a62;
  }
</style>
