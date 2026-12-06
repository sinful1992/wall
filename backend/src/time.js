const DAY_MS = 86_400_000;

/** Offset (ms) of a time zone from UTC at a given instant. */
export function tzOffset(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant when the wall clock in `timeZone` reads `key` (YYYY-MM-DD) at `hhmm`. */
export function zonedTime(key, hhmm, timeZone) {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10), h, m);
  let t = guess - tzOffset(new Date(guess), timeZone);
  t = guess - tzOffset(new Date(t), timeZone);
  return new Date(t);
}

export function dateKey(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function addDays(key, n) {
  return new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday, from a YYYY-MM-DD key. */
export function weekday(key) {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

/** Notes (e.g. bin day) that fall on each of the next `days` days starting today. */
export function notesFor(notes, todayKey, days = 7) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const key = addDays(todayKey, i);
    for (const n of notes) {
      if (weekday(key) !== n.weekday) continue;
      if (n.everyWeeks > 1) {
        const weeks = Math.round((Date.parse(key) - Date.parse(n.anchor)) / (7 * DAY_MS));
        if (((weeks % n.everyWeeks) + n.everyWeeks) % n.everyWeeks !== 0) continue;
      }
      out.push({ date: key, label: n.label, text: n.text });
    }
  }
  return out;
}
