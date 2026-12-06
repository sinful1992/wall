<script>
  /**
   * filter mode: tap filters, press and hold asks to recolour the chip.
   * legend mode: chips only name the colours; a tap asks to recolour.
   */
  let { chips, selected = null, onselect = () => {}, canEdit = false, onedit = () => {}, mode = 'filter' } = $props();

  let holdTimer;
  let held = false;

  function down(c) {
    held = false;
    if (!canEdit || c.fixed || mode === 'legend') return;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => {
      held = true;
      onedit(c);
    }, 600);
  }
  function cancelHold() {
    clearTimeout(holdTimer);
  }
  function click(c) {
    if (held) {
      held = false;
      return;
    }
    if (mode === 'legend') {
      if (canEdit) onedit(c);
      return;
    }
    onselect(c.id);
  }
</script>

<div class="chips">
  {#each chips as c (c.id)}
    <button
      class="chip"
      class:on={mode === 'filter' && selected === c.id}
      aria-pressed={mode === 'filter' ? selected === c.id : undefined}
      aria-label={mode === 'legend' && canEdit ? `${c.name}: change colour` : undefined}
      onpointerdown={() => down(c)}
      onpointerup={cancelHold}
      onpointerleave={cancelHold}
      oncontextmenu={(e) => e.preventDefault()}
      onclick={() => click(c)}
    >
      <span class="cdot" style="background:{c.color}"></span>{c.name}
    </button>
  {/each}
</div>

<style>
  .chips {
    display: flex;
    gap: 10px;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 16px;
    border: 2px solid transparent;
    border-radius: 22px;
    background: var(--card);
    font-weight: 600;
    font-size: 15px;
    -webkit-touch-callout: none;
  }
  .chip.on {
    border-color: var(--ink);
  }
  .cdot {
    width: 12px;
    height: 12px;
    border-radius: 6px;
  }
</style>
