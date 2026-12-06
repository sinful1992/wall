#!/usr/bin/env node
// Release helpers for CI (no dependencies):
//   node scripts/release-meta.mjs write <app.apk> <versionCode> <versionName> <out app.json>
//       writes {versionCode, versionName, sha256, size} for the APK the server will offer
//   node scripts/release-meta.mjs check <previous app.json | "none"> <new app.json> [floor]
//       fails unless the new versionCode is higher than the last published one (and than floor),
//       because Android refuses to install a lower code over a higher one
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_CODE = 2_100_000_000; // Android's largest versionCode

export function metaFor(bytes, versionCode, versionName) {
  const code = Number(versionCode);
  if (!Number.isSafeInteger(code) || code < 1 || code > MAX_CODE) throw new Error(`bad versionCode "${versionCode}"`);
  if (typeof versionName !== 'string' || !versionName || versionName.length > 40) throw new Error(`bad versionName "${versionName}"`);
  return { versionCode: code, versionName, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length };
}

/**
 * Returns an error message, or null when `next` may be published after `prev` (null = nothing
 * published with an app.json yet). Anything unreadable fails closed.
 */
export function checkNewer(prev, next, floor = 0) {
  if (!Number.isSafeInteger(next?.versionCode) || next.versionCode < 1 || next.versionCode > MAX_CODE) return 'the new app.json has no valid versionCode';
  if (!Number.isSafeInteger(floor) || floor < 0) return `bad floor "${floor}"`;
  if (prev !== null && !Number.isSafeInteger(prev?.versionCode)) return 'the last published app.json has no valid versionCode';
  const last = Math.max(prev ? prev.versionCode : 0, floor);
  if (next.versionCode <= last) return `versionCode ${next.versionCode} is not above the last published ${last}: the tablet would refuse it`;
  return null;
}

function main([cmd, ...args]) {
  if (cmd === 'write') {
    const [apk, code, name, out] = args;
    const meta = metaFor(readFileSync(apk), code, name);
    writeFileSync(out, `${JSON.stringify(meta)}\n`);
    console.log(JSON.stringify(meta));
    return 0;
  }
  if (cmd === 'check') {
    const [prevFile, nextFile, floor = '0'] = args;
    let prev = null;
    // "none": the last image has no app.json (before 0.3.0); a file that is there must be readable
    if (prevFile !== 'none') {
      try {
        prev = JSON.parse(readFileSync(prevFile, 'utf8'));
      } catch {
        console.error(`cannot read ${prevFile}`);
        return 1;
      }
    }
    const err = checkNewer(prev, JSON.parse(readFileSync(nextFile, 'utf8')), Number(floor));
    if (err) {
      console.error(err);
      return 1;
    }
    console.log('versionCode goes up: ok');
    return 0;
  }
  console.error('usage: release-meta.mjs write <apk> <code> <name> <out> | check <prev|none> <next> [floor]');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
export { main };
