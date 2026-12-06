<script>
  import { PALETTE } from './logic.js';

  /** Colour picker sheet. Lives at the top level so the sliding pages cannot move it off-screen. */
  let { chip, onpick, oncancel } = $props();
</script>

<div class="scrim" role="presentation" onclick={oncancel}></div>
<div class="sheet" role="dialog" aria-label="Colour for {chip.name}" data-testid="color-sheet">
  <div class="shead">
    <span class="stitle">Colour for {chip.name}</span>
    <button class="close" onclick={oncancel}>Cancel</button>
  </div>
  <div class="swatches">
    {#each PALETTE as color (color)}
      <button class="swatch" class:current={color === chip.color} style="background:{color}" aria-label="Use {color}" onclick={() => onpick(color)}></button>
    {/each}
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(28, 27, 25, 0.18);
    z-index: 10;
  }
  .sheet {
    position: fixed;
    left: 32px;
    bottom: 84px;
    z-index: 11;
    background: var(--card);
    border-radius: 24px;
    padding: 20px 22px 22px;
    box-shadow: 0 8px 30px rgba(0, 0, 0, 0.12);
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .shead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }
  .stitle {
    font-size: 18px;
    font-weight: 700;
  }
  .close {
    height: 44px;
    padding: 0 16px;
    border: 0;
    border-radius: 22px;
    background: var(--bg);
    font-weight: 600;
    font-size: 15px;
  }
  .swatches {
    display: grid;
    grid-template-columns: repeat(6, 52px);
    gap: 12px;
  }
  .swatch {
    width: 52px;
    height: 52px;
    border-radius: 26px;
    border: 0;
    outline: 3px solid transparent;
    outline-offset: 3px;
  }
  .swatch.current {
    outline-color: var(--ink);
  }
</style>
