import { readFileSync, writeFileSync, renameSync } from 'node:fs';

const HEX = /^#[0-9A-F]{6}$/;

/** Keep only well-formed entries from a settings file someone may have edited by hand. */
function clean(raw) {
  const map = (m) =>
    m && typeof m === 'object' && !Array.isArray(m)
      ? Object.fromEntries(Object.entries(m).filter(([, v]) => typeof v === 'string' && HEX.test(v)))
      : {};
  return {
    people: map(raw?.people),
    hosts: map(raw?.hosts),
    everyone: typeof raw?.everyone === 'string' && HEX.test(raw.everyone) ? raw.everyone : null
  };
}

/**
 * Colour choices made on the tablet (tap a calendar name, or hold a host chip). Saved in
 * DATA_DIR/settings.json and laid over config.yaml, so a colour change needs no file editing.
 */
export function createSettings(path) {
  let s = { people: {}, hosts: {}, everyone: null };
  if (path) {
    try {
      s = clean(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      /* no settings yet */
    }
  }

  /** Write first, then switch: a failed write leaves the screen and the file in step. */
  function commit(next) {
    if (path) {
      writeFileSync(`${path}.tmp`, JSON.stringify(next, null, 2));
      renameSync(`${path}.tmp`, path);
    }
    s = next;
  }

  return {
    /** Returns an error string, or null when saved. */
    setColor(config, { kind, id, color }) {
      const c = String(color ?? '').toUpperCase();
      if (!HEX.test(c)) return 'colour must look like #3A5BC7';
      let next;
      if (kind === 'everyone') next = { ...s, everyone: c };
      else if (kind === 'person' && config.people.some((p) => p.id === id)) next = { ...s, people: { ...s.people, [id]: c } };
      else if (kind === 'host' && config.hosts.some((h) => h.id === id)) next = { ...s, hosts: { ...s.hosts, [id]: c } };
      else return 'unknown chip';
      commit(next);
      return null;
    },
    apply(config) {
      return {
        everyone: { ...config.everyone, color: s.everyone ?? config.everyone.color },
        people: config.people.map((p) => ({ ...p, color: Object.hasOwn(s.people, p.id) ? s.people[p.id] : p.color })),
        hosts: config.hosts.map((h) => ({ ...h, color: Object.hasOwn(s.hosts, h.id) ? s.hosts[h.id] : h.color }))
      };
    }
  };
}
