const MAX_LINE = 500;

// Hiding too much is fine (a word in a log line), hiding too little is not: the matching is loose
// on purpose. A name containing a secret-sounding word, in any case style, followed by = or :.
const SECRET_NAME = /token|passw(?:or)?d|passphrase|pass|pwd|secret|private[_-]?key|api[_-]?key|key|auth|credential|session|sid|cookie|sig/i;
// a quoted value is taken whole, up to its closing quote (or the end of the line)
const VALUE = `("(?:[^"\\\\]|\\\\.)*"?|'[^']*'?|[^\\s"'&]+)`;
// Each rule: a regex with (keep)(value) groups, and optionally a test on the name it found.
// Names are matched as whole runs (the lookbehind stops the engine retrying inside a run), and the
// secret words are checked afterwards, so a long line cannot make the matching slow.
const RULES = [
  // passwords in URLs: scheme://user:password@host, also with an empty user (redis://:pw@redis)
  { re: /((?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)([^\s@/]+)(?=@)/gi },
  // Authorization / Cookie headers: everything after the colon
  { re: /((?:proxy-)?authorization\s*["']?\s*[:=]\s*)(.+)$/gim },
  { re: /((?:set-)?cookie\s*["']?\s*[:=]\s*)(.+)$/gim },
  // name = value / name: value / "name": "value" (DB_PASSWORD, accessToken, X-Api-Key, secret_key_base)
  { re: new RegExp(`((?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]+)["']?\\s*[=:]\\s*)${VALUE}`, 'g'), name: true },
  // command-line flags: --password x, --token=x
  { re: new RegExp(`((?<![A-Za-z0-9_-])--?([A-Za-z0-9][A-Za-z0-9_-]*)[ =])${VALUE}`, 'g'), name: true },
  // a few words also hide a value after a plain space: "apikey abc123", "password hunter2"
  { re: new RegExp(`((?<![A-Za-z0-9])(?:api[_-]?key|apikey|passw(?:or)?d|passphrase)\\s+)${VALUE}`, 'gi') },
  // query strings: ?apikey=..., &X-Plex-Token=...
  { re: /([?&]([A-Za-z0-9_-]+)=)([^&\s"']+)/g, name: true },
  // bare JSON web tokens, and webhook URLs whose path is the secret (Slack, Discord)
  { re: /()(eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+)/g },
  { re: /(https:\/\/hooks\.slack\.com\/services\/)([^\s"']+)/gi },
  { re: /(https:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\/)([^\s"']+)/gi },
  // bearer / basic schemes anywhere
  { re: /(Bearer\s+)([A-Za-z0-9\-._~+/]+=*)/gi },
  { re: /(Basic\s+)([A-Za-z0-9+/]{8,}=*)/gi }
];

/** Colour codes and other control characters (tabs stay): they would split words and garble the sheet. */
export function cleanLine(line) {
  return String(line)
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-_]/g, '')
    .replace(/[\x00-\x08\x0a-\x1f\x7f]/g, '');
}

const quoteOf = (v) => (/^["']/.test(v) ? v[0] : '');
const hidden = (v) => /^["']?\*\*\*["']?$/.test(v);

const masked = (v) => (hidden(v) ? v : `${quoteOf(v)}***${quoteOf(v)}`);

/**
 * One rule over a line. For a rule with a name, a pair whose name is not secret-sounding gives up
 * only its name, so its value is still searched (env=TOKEN=abc, url=...?token=x).
 */
function applyRule(line, { re, name }) {
  re.lastIndex = 0;
  let out = '';
  let from = 0;
  let m;
  while ((m = re.exec(line))) {
    const keep = m[1];
    const value = name ? m[3] : m[2];
    if (name && !SECRET_NAME.test(m[2])) {
      re.lastIndex = m.index + keep.length;
      continue;
    }
    out += line.slice(from, m.index) + keep + masked(value);
    from = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex += 1;
  }
  return out + line.slice(from);
}

/** Hide secret-looking values in one log line and cut it to 500 characters. */
export function maskLine(line) {
  // only the first 500 characters are shown, so masking more than a few thousand is wasted work
  let out = cleanLine(String(line).slice(0, 4000));
  for (const rule of RULES) out = applyRule(out, rule);
  if (out.length > MAX_LINE) out = `${out.slice(0, MAX_LINE - 1)}…`;
  return out;
}

/** Masks every line; `masked` counts the lines where a value was hidden (cleaning or cutting alone does not count). */
export function maskLines(lines) {
  let masked = 0;
  const out = lines.map((l) => {
    const m = maskLine(l);
    const c = cleanLine(String(l).slice(0, 4000));
    const plain = c.length > MAX_LINE ? `${c.slice(0, MAX_LINE - 1)}…` : c;
    if (m !== plain) masked += 1;
    return m;
  });
  return { lines: out, masked };
}
