import http from 'node:http';

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

/**
 * Minimal Docker Engine client over the unix socket. It only knows two calls:
 * inspect a container, restart it and read the tail of its log. Nothing else is reachable from the dashboard.
 */
export function createDocker({ socketPath = '/var/run/docker.sock', request = http.request, deadlineMs = 90_000 } = {}) {
  function call(method, path, { binary = false } = {}) {
    return new Promise((resolve, reject) => {
      // a reply that starts and then drops must still settle, or every later check would wait on it
      const dropped = () => reject(new Error('docker connection dropped'));
      const deadline = setTimeout(() => req.destroy(new Error('docker timeout')), deadlineMs);
      const done = (fn) => (v) => {
        clearTimeout(deadline);
        fn(v);
      };
      const req = request({ socketPath, method, path, timeout: 70_000 }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on(
          'end',
          done(() => {
            const buf = Buffer.concat(chunks);
            resolve({ status: res.statusCode, body: binary ? buf : buf.toString('utf8') });
          })
        );
        res.on('error', done(reject));
        res.on('aborted', done(dropped));
        res.on('close', done(() => res.complete || dropped()));
      });
      req.on('timeout', () => req.destroy(new Error('docker timeout')));
      req.on('error', done(reject));
      req.end();
    });
  }

  function checkName(name) {
    if (!NAME.test(name ?? '')) throw new Error(`bad container name "${name}"`);
    return encodeURIComponent(name);
  }

  return {
    async inspect(name) {
      const { status, body } = await call('GET', `/containers/${checkName(name)}/json`);
      if (status === 404) return { exists: false, running: false, health: null, startedAt: null };
      if (status !== 200) throw new Error(`docker inspect ${name}: HTTP ${status}`);
      const s = JSON.parse(body).State ?? {};
      return { exists: true, running: Boolean(s.Running), health: s.Health?.Status ?? null, startedAt: s.StartedAt ?? null };
    },
    async restart(name) {
      const { status, body } = await call('POST', `/containers/${checkName(name)}/restart?t=20`);
      if (status !== 204) throw new Error(`docker restart ${name}: HTTP ${status} ${body.slice(0, 200)}`);
    },
    /** The last `tail` log lines (stdout+stderr, docker timestamps on), oldest first. */
    async logs(name, tail) {
      const n = clampLines(tail);
      const { status, body } = await call('GET', `/containers/${checkName(name)}/logs?stdout=1&stderr=1&timestamps=1&tail=${n}`, { binary: true });
      if (status !== 200) throw new Error(`docker logs ${name}: HTTP ${status}`);
      return splitLogLines(demux(body)).slice(-n);
    }
  };
}

/** Log line count: default 50, whole numbers 1..200. */
export function clampLines(v) {
  const n = Math.trunc(Number(v));
  if (v == null || v === '' || Number.isNaN(n)) return 50;
  return Math.max(1, Math.min(200, n));
}

/**
 * A container without a TTY sends its log as frames: [stream 0-2, 0, 0, 0, size (4 bytes BE)] + payload.
 * A TTY container sends plain bytes. Whatever does not parse as a frame is taken as plain text.
 */
export function demux(buf) {
  const parts = [];
  let i = 0;
  const headerAt = (j) => buf[j] <= 2 && !buf[j + 1] && !buf[j + 2] && !buf[j + 3];
  while (i < buf.length) {
    if (buf.length - i < 8) {
      // a cut-off frame header after frames is dropped; anything else is plain text
      if (!(i > 0 && headerAt(i))) parts.push(buf.subarray(i));
      break;
    }
    if (!headerAt(i)) {
      parts.push(buf.subarray(i));
      break;
    }
    const size = buf.readUInt32BE(i + 4);
    parts.push(buf.subarray(i + 8, i + 8 + size));
    i += 8 + size;
  }
  // decode once: a character split across two frames stays whole
  return Buffer.concat(parts).toString('utf8');
}

export function splitLogLines(text) {
  return text
    .split('\n')
    .map((l) => l.replace(/\r/g, ''))
    .filter((l) => l.length > 0);
}
