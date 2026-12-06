<script>
  import Icon from './Icon.svelte';
  import { eventWhen, personOf, tint } from './logic.js';

  /** One event in full: who, when, where and its notes. Lives at the top level like the colour sheet. */
  let { event, config, onclose, onactivity = () => {} } = $props();

  const p = $derived(personOf(config, event.person));
  const when = $derived(eventWhen(event, config.timezone));
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<div class="scrim" role="presentation" data-testid="event-scrim" onclick={onclose}></div>
<div class="sheet" role="dialog" aria-label={event.title} data-testid="event-sheet" style="--person:{p.color}; --tint:{tint(p.color, 0.88)}">
  <div class="shead">
    <div class="titles">
      <h2 class="stitle">{event.title}</h2>
      <div class="meta">
        <span class="who"><span class="badge">{p.initial}</span>{p.name}</span>
        <span class="when"><Icon name="time" size={18} stroke={1.8} color="#5E5A53" />{when}</span>
      </div>
      {#if event.where}
        <div class="where"><Icon name="pin" size={18} stroke={1.8} color="#5E5A53" /><span>{event.where}</span></div>
      {/if}
    </div>
    <button class="close" aria-label="Close" data-testid="event-sheet-close" onclick={onclose}><Icon name="close" size={22} stroke={2} /></button>
  </div>
  {#if event.notes}
    <div class="notes" data-testid="event-sheet-notes" onscroll={onactivity}>{event.notes}</div>
  {/if}
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(28, 27, 25, 0.24);
    z-index: 10;
  }
  .sheet {
    position: fixed;
    left: 50%;
    bottom: 28px;
    transform: translateX(-50%);
    width: min(760px, calc(100% - 48px));
    max-height: calc(100% - 96px);
    z-index: 11;
    background: var(--card);
    border-radius: 24px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.16);
    border-left: 10px solid var(--person);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .shead {
    display: flex;
    align-items: flex-start;
    gap: 20px;
    padding: 22px 22px 18px 24px;
    flex: none;
  }
  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .stitle {
    font-family: var(--display);
    font-size: 28px;
    line-height: 1.15;
    font-weight: 600;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 18px;
    font-size: 16px;
    color: var(--ink-2);
  }
  .who,
  .when,
  .where {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .who {
    color: var(--ink);
    font-weight: 600;
    background: var(--tint);
    border-radius: 18px;
    padding: 3px 12px 3px 3px;
  }
  .badge {
    width: 28px;
    height: 28px;
    border-radius: 14px;
    background: var(--person);
    color: #fff;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .where {
    font-size: 16px;
    color: var(--ink-2);
    min-width: 0;
  }
  .where span {
    overflow-wrap: anywhere;
  }
  .close {
    width: 48px;
    height: 48px;
    flex: none;
    border: 0;
    border-radius: 24px;
    background: var(--bg);
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .notes {
    margin: 0 22px 22px 24px;
    padding: 18px 20px;
    border-radius: 16px;
    background: var(--bg);
    font-size: 17px;
    line-height: 1.45;
    color: #3d3a35;
    max-height: 360px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-height: 0;
  }
</style>
