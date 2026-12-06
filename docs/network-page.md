# Network page — design note

Made with the frontend-design skill. The brief pins the visual system
(the wall's paper background #F4F2EE, white cards, Space Grotesk numbers, Inter text, the Lab ink
colours), so the new page reuses those tokens and spends its one bold move on structure.

**Subject.** House DNS and remote access, read from across a room: "is the internet's phone book
working, and if not, where does it break?"

**The one memorable element: the DNS path.** A question from a phone travels
Home devices → Pi-hole → DNS proxy → Cloudflare. That *is* a sequence, so the page draws it as a
route: four stations joined by a thick line. Each station has a dot and an answer time; a broken
hop turns its line and the stations after it amber, so the break point is visible without reading.
Above it, one plain sentence says the verdict ("Names resolve normally", "The DNS proxy isn't
answering", "Cloudflare can't be reached"), in the display face at the size of the Lab's 20/20.

**Below the path, three quiet cards** (no new colours, no gradients, one radius as on Lab):
- Pi-hole: questions today (big), a two-part bar blocked/allowed with the % blocked, the most
  blocked domain, devices asking. "Blocking is off" turns the card amber.
- VPN tunnel (PIA): up/down, last handshake age, traffic down/up.
- Remote devices (Tailscale): one row per device, online dot, "now" or "seen 3 h ago".

**Container DNS** sits directly under the path as one line, because it is the path's other end:
"All 34 containers can look up names" or, amber, "4 containers are stuck on a dead DNS address" +
"Restart 4" (confirm lists the names first).

Rejected: a big "% blocked" hero number (the default stat-tile treatment, and it says nothing about
whether DNS works); per-card coloured headers; a monospace face for numbers.
