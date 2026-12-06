import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const MAX = 20;
const BY = new Set(['tablet', 'web', 'group', 'dns']);
const RESULT = new Set(['pending', 'ok', 'failed']);
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

/** An entry read back from the file must look exactly like one this code wrote. */
const valid = (x) => x && str(x.id, 128) && str(x.name, 128) && str(x.at, 40) && !Number.isNaN(Date.parse(x.at)) && x.action === 'restart' && BY.has(x.by) && RESULT.has(x.result);

/**
 * Recent restarts, newest first, at most 20. Kept in memory and, when `file` is given, in a small
 * JSON file so the list survives a dashboard restart. A failed write only loses persistence.
 */
export function createActivity(file, now = () => Date.now()) {
  let items = [];
  if (file) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (Array.isArray(raw)) items = raw.filter(valid).slice(0, MAX).map(({ at, id, name, action, by, result }) => ({ at, id, name, action, by, result }));
    } catch {
      /* no file yet, or a broken one: start empty */
    }
    // a restart that was running when the dashboard stopped never reported back
    items = items.map((x) => (x.result === 'pending' ? { ...x, result: 'failed' } : x));
  }

  function save() {
    if (!file) return;
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify(items));
      renameSync(`${file}.tmp`, file);
    } catch {
      /* read-only data dir */
    }
  }

  return {
    /** Adds a pending entry and returns a function that settles it as ok/failed. */
    start({ id, name, action = 'restart', by }) {
      const entry = { at: new Date(now()).toISOString(), id, name, action, by: BY.has(by) ? by : 'web', result: 'pending' };
      items = [entry, ...items].slice(0, MAX);
      save();
      return (ok) => {
        entry.result = ok ? 'ok' : 'failed';
        save();
      };
    },
    list: () => items.map((x) => ({ ...x }))
  };
}
