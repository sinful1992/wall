import http from 'node:http';
import { open, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { createAllow, createHostCheck, cleanIp } from './net.js';
import { describeApk } from './apk.js';
import { clampLines } from './docker.js';
import { maskLines } from './mask.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json',
  '.apk': 'application/vnd.android.package-archive'
};

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"
};

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}

export function tokenMatches(given, expected) {
  if (typeof given !== 'string' || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Per-key cooldown plus a global cap, so a stuck finger or a script cannot restart-loop a service. */
export function createLimiter({ perIdMs = 60_000, windowMs = 10 * 60_000, maxInWindow = 10, now = () => Date.now() } = {}) {
  const lastById = new Map();
  let recent = [];
  return function take(id) {
    const t = now();
    recent = recent.filter((x) => t - x < windowMs);
    if (lastById.has(id) && t - lastById.get(id) < perIdMs) return false;
    if (recent.length >= maxInWindow) return false;
    lastById.set(id, t);
    recent.push(t);
    return true;
  };
}

/**
 * Read a small request body. Over `limit` it keeps draining (so the client can read the 413),
 * and only cuts the connection past `hardLimit`.
 */
export function readBody(req, limit, hardLimit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > hardLimit) {
        reject(new Error('too large'));
        req.destroy();
      } else if (size <= limit) chunks.push(c);
    });
    req.on('end', () => (size > limit ? reject(new Error('too large')) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

/** Who asked: the native tablet app (Android's HTTP client says Dalvik) or a browser. */
export const clientKind = (ua) => (/\bDalvik\//.test(String(ua ?? '')) ? 'tablet' : 'web');

export function createServer({ app, staticDir, apk = async () => null, limiter: givenLimiter, log = console }) {
  let limiter = givenLimiter ?? createLimiter();
  const allowed = createAllow(app.config.allowNetworks);
  const hostOk = createHostCheck(app.config.allowHosts ?? []);
  const restartable = new Set(app.config.services.filter((s) => s.restart && s.container).map((s) => s.id));
  const groups = new Set(app.config.services.map((s) => s.group));
  const tokenOk = (req) => tokenMatches(req.headers['x-device-token'], app.config.deviceToken);
  const noToken = (res) => send(res, 401, { error: 'device token missing or wrong' });

  function startRestart(id, by, ip) {
    log.info?.(`restart ${id} by ${by} from ${ip}`);
    app.restart(id, by).catch((err) => log.error?.(`restart ${id} failed: ${err.message}`));
  }

  function send(res, status, body, extra = {}) {
    const json = JSON.stringify(body);
    res.writeHead(status, { ...HEADERS, 'content-type': 'application/json', 'cache-control': 'no-store', ...extra });
    res.end(json);
  }

  async function serveStatic(req, res, pathname) {
    if (!staticDir) return send(res, 404, { error: 'not found' });
    let rel;
    try {
      // pathname always starts with '/', so normalize() clamps any '..' at the static root
      rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    } catch {
      return send(res, 400, { error: 'bad path' });
    }
    let file = join(staticDir, rel || 'index.html');
    let st = await stat(file).catch(() => null);
    if (!st || st.isDirectory()) {
      // SPA: unknown paths get the app; missing assets stay 404 so stale caches notice.
      if (extname(rel)) return send(res, 404, { error: 'not found' });
      file = join(staticDir, 'index.html');
      st = await stat(file).catch(() => null);
      if (!st) return send(res, 404, { error: 'not found' });
    }
    const immutable = /[/\\]assets[/\\]/.test(file);
    return sendFile(req, res, file, st, { 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  }

  async function sendFile(req, res, file, st, extra) {
    // open before the headers go out, so an unreadable file is a clean 500, not a crash
    const fh = await open(file, 'r').catch(() => null);
    if (!fh) return send(res, 500, { error: 'cannot read file' });
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    res.writeHead(200, {
      ...HEADERS,
      'content-type': type,
      'content-length': st.size,
      ...extra
    });
    if (req.method === 'HEAD') {
      await fh.close();
      return res.end();
    }
    const stream = fh.createReadStream();
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy()); // client left mid-file: free the handle now
    stream.pipe(res);
  }

  async function handle(req, res) {
    const ip = cleanIp(req.socket.remoteAddress);
    if (!allowed(ip)) return send(res, 403, { error: 'not from the home network' });
    if (!hostOk(req.headers.host)) return send(res, 403, { error: 'unknown host name' });
    const url = new URL(req.url, 'http://local');
    const { pathname } = url;

    if (pathname === '/healthz') return send(res, 200, { ok: true });

    if (pathname === '/api/state') {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, { allow: 'GET' });
      return send(res, 200, app.snapshot());
    }

    const m = pathname.match(/^\/api\/restart\/([^/]+)$/);
    if (m) {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, { allow: 'POST' });
      if (!tokenOk(req)) return noToken(res);
      const id = safeDecode(m[1]);
      if (!restartable.has(id)) return send(res, 404, { error: 'not a restartable service' });
      if (app.health.isRestarting(id)) return send(res, 409, { error: 'already restarting' });
      if (!limiter(id)) return send(res, 429, { error: 'too many restarts, wait a minute' });
      startRestart(id, clientKind(req.headers['user-agent']), ip);
      return send(res, 202, { ok: true, id, status: 'restarting' });
    }

    if (pathname === '/api/restart-group') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, { allow: 'POST' });
      if (!tokenOk(req)) return noToken(res);
      let body;
      try {
        body = JSON.parse(await readBody(req, 1024));
      } catch (err) {
        return send(res, err.message === 'too large' ? 413 : 400, { error: err.message === 'too large' ? 'body too large' : 'body must be JSON' });
      }
      const group = body?.group;
      if (typeof group !== 'string' || !group) return send(res, 400, { error: 'group is required' });
      if (!groups.has(group)) return send(res, 404, { error: 'unknown group' });
      const ids = [];
      const skipped = [];
      for (const id of app.groupCandidates(group)) {
        if (!limiter(id)) skipped.push({ id, reason: 'rate limited' });
        else ids.push(id);
      }
      for (const id of ids) startRestart(id, 'group', ip);
      if (!ids.length) return send(res, 200, { ok: true, group, ids, skipped });
      return send(res, 202, { ok: true, group, ids, skipped });
    }

    if (pathname === '/api/dns/restart-stuck') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, { allow: 'POST' });
      if (!tokenOk(req)) return noToken(res);
      const r = app.restartStuck('dns');
      if (r.error) return send(res, r.status, { error: r.error });
      log.info?.(`restart stuck-DNS containers ${r.names.join(' ') || '(none)'} from ${ip}`);
      r.done?.catch(() => {});
      return send(res, r.status, { ok: true, names: r.names });
    }

    const lm = pathname.match(/^\/api\/logs\/([^/]+)$/);
    if (lm) {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, { allow: 'GET' });
      if (!tokenOk(req)) return noToken(res);
      const id = safeDecode(lm[1]);
      if (!restartable.has(id)) return send(res, 404, { error: 'no logs for this service' });
      let raw;
      try {
        raw = await app.logs(id, clampLines(url.searchParams.get('lines')));
      } catch (err) {
        log.error?.(`logs ${id} failed: ${err.message}`);
        return send(res, 502, { error: 'could not read the log from Docker' });
      }
      const { lines, masked } = maskLines(raw);
      return send(res, 200, { id, lines, masked });
    }

    const im = pathname.match(/^\/api\/jellyfin\/image\/([^/]+)$/);
    if (im) {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, { allow: 'GET' });
      let img = null;
      try {
        img = await app.jellyfinImage?.(safeDecode(im[1]));
      } catch (err) {
        log.error?.(`jellyfin image failed: ${err.message}`);
        return send(res, 502, { error: 'could not get the picture from Jellyfin' });
      }
      if (!img) return send(res, 404, { error: 'no picture' });
      res.writeHead(200, { ...HEADERS, 'content-type': img.type, 'content-length': img.body.length, 'cache-control': 'private, max-age=3600' });
      return res.end(img.body);
    }

    if (pathname === '/api/app/version') {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' }, { allow: 'GET' });
      const a = await apk();
      if (!a) return send(res, 404, { error: 'no app file on the server' });
      return send(res, 200, describeApk(a));
    }

    if (pathname === '/api/mock/reset' && app.mock && req.method === 'POST') {
      await app.resetMock();
      limiter = givenLimiter ?? createLimiter();
      return send(res, 200, { ok: true });
    }

    if (pathname === '/api/settings/color') {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' }, { allow: 'POST' });
      if (!tokenOk(req)) return noToken(res);
      let body;
      try {
        body = JSON.parse(await readBody(req, 1024));
      } catch (err) {
        return send(res, err.message === 'too large' ? 413 : 400, { error: err.message === 'too large' ? 'body too large' : 'body must be JSON' });
      }
      const error = app.setColor(body ?? {});
      if (error) return send(res, 400, { error });
      return send(res, 200, { ok: true });
    }

    if (pathname === '/app.apk') {
      // the tablet app: the one /api/app/version describes (baked into the image, or a newer DATA_DIR override)
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' }, { allow: 'GET, HEAD' });
      const a = await apk();
      const st = a ? await stat(a.file).catch(() => null) : null;
      if (!st || !st.isFile()) return send(res, 404, { error: 'no app file on the server' });
      return sendFile(req, res, a.file, st, { 'cache-control': 'no-store', 'content-disposition': 'attachment; filename="wall-dashboard.apk"' });
    }

    if (pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
    return serveStatic(req, res, pathname);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      log.error?.(err);
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
      else res.destroy();
    });
  });
}
