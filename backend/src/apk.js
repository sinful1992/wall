import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const HEX64 = /^[0-9a-f]{64}$/;
/** Android's largest versionCode: a higher one could never install, and would hide every later release. */
export const MAX_VERSION_CODE = 2_100_000_000;

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file)
      .on('error', reject)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Picks the tablet app the server offers. Each candidate folder holds app.apk + app.json
 * ({versionCode, versionName, sha256}); CI bakes one into the image, and DATA_DIR may hold a
 * manual override. A candidate only counts when its JSON is valid and the file's real size and
 * sha256 match it, so a half-copied or tampered file is never offered. The highest versionCode
 * wins (the baked one on a tie). `/app.apk` and `/api/app/version` both use this one result.
 */
export function createApkSource(dirs, { hash = sha256File } = {}) {
  const cache = new Map(); // file -> { key, sha256 }

  async function candidate(dir) {
    const file = join(dir, 'app.apk');
    const [st, raw] = await Promise.all([stat(file).catch(() => null), readFile(join(dir, 'app.json'), 'utf8').catch(() => null)]);
    if (!st?.isFile() || raw == null) return null;
    let meta;
    try {
      meta = JSON.parse(raw);
    } catch {
      return null;
    }
    const code = meta?.versionCode;
    if (!Number.isSafeInteger(code) || code < 1 || code > MAX_VERSION_CODE || typeof meta.versionName !== 'string' || !meta.versionName || meta.versionName.length > 40) return null;
    if (typeof meta.sha256 !== 'string' || !HEX64.test(meta.sha256)) return null;
    const key = `${st.size}:${st.mtimeMs}`;
    let c = cache.get(file);
    if (c?.key !== key) {
      c = { key, sha256: await hash(file).catch(() => null) };
      cache.set(file, c);
    }
    if (c.sha256 !== meta.sha256) return null;
    if (meta.size != null && meta.size !== st.size) return null;
    return { file, size: st.size, versionCode: code, versionName: meta.versionName, sha256: c.sha256 };
  }

  return async function current() {
    let best = null;
    for (const dir of dirs.filter(Boolean)) {
      const c = await candidate(dir);
      if (c && (!best || c.versionCode > best.versionCode)) best = c;
    }
    return best;
  };
}

/** The public description of the chosen app (no file path). */
export const describeApk = (a) => ({ versionCode: a.versionCode, versionName: a.versionName, sha256: a.sha256, size: a.size, url: '/app.apk' });
