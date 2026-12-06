<script>
  let { name, size = 24, color = 'currentColor', stroke = 1.6 } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={stroke} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if name === 'rain'}
    <path d="M17.5 17H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 10a3.5 3.5 0 0 1-1 7z" /><path d="M9 20l-1 2M13 20l-1 2M17 20l-1 2" />
  {:else if name === 'cloud'}
    <path d="M17.5 19H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 12a3.5 3.5 0 0 1-1 7z" />
  {:else if name === 'partly'}
    <path d="M8 3v1.5M3.5 8H2M4.5 4.5l1 1M12.5 5.5l1-1" /><path d="M5.5 10.5A3.5 3.5 0 0 1 11.6 7" /><path d="M17.5 20H9a3.5 3.5 0 1 1 .8-6.9A5 5 0 0 1 18.5 14a3 3 0 0 1-1 6z" />
  {:else if name === 'clear'}
    <circle cx="12" cy="12" r="4.5" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  {:else if name === 'night'}
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
  {:else if name === 'fog'}
    <path d="M4 9h16M2 13h20M5 17h14" />
  {:else if name === 'snow'}
    <path d="M17.5 15H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 8a3.5 3.5 0 0 1-1 7z" /><path d="M8 19h.01M12 21h.01M16 19h.01M10 22h.01M14 18h.01" />
  {:else if name === 'storm'}
    <path d="M17.5 15H7a4 4 0 1 1 .9-7.9A5.5 5.5 0 0 1 18.5 8a3.5 3.5 0 0 1-1 7z" /><path d="M13 16l-2 3h3l-2 3" />
  {:else if name === 'chevron-right'}
    <path d="M9 6l6 6-6 6" />
  {:else if name === 'chevron-left'}
    <path d="M15 6l-6 6 6 6" />
  {:else if name === 'list'}
    <path d="M3 6h18M3 12h18M3 18h12" />
  {:else if name === 'warning'}
    <path d="M12 8v5M12 17h.01" /><path d="M10.3 3.9L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  {:else if name === 'restart'}
    <path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v5h-5" />
  {:else if name === 'close'}
    <path d="M6 6l12 12M18 6L6 18" />
  {:else if name === 'play'}
    <path d="M7 4.5v15l12-7.5z" />
  {:else if name === 'pause'}
    <path d="M8 5v14M16 5v14" />
  {:else if name === 'music'}
    <path d="M9 18V5l11-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="17" cy="16" r="3" />
  {:else if name === 'film'}
    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" />
  {:else if name === 'note'}
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h4" />
  {:else if name === 'pin'}
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" />
  {:else if name === 'time'}
    <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
  {:else if name === 'offline'}
    <path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.8M19 12.9a10 10 0 0 0-2.4-1.6M2 8.8a15 15 0 0 1 4.2-2.7M22 8.8A15 15 0 0 0 11 5" /><path d="M12 20h.01" />
  {/if}
</svg>
