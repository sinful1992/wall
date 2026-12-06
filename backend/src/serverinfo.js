/** "sha-1234567" from the full commit the image was built from, or "dev". */
export function imageTag(sha) {
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/.test(sha) ? `sha-${sha.slice(0, 7)}` : 'dev';
}

/**
 * What the server runs. `latest` / `updateAvailable` stay in the API shape the app reads, but the
 * server does not look for newer images; a release is a
 * deploy, and the tablet app updates from this server.
 */
export function createServerInfo({ version, sha }) {
  const image = imageTag(sha);
  return () => ({ version, image, latest: null, updateAvailable: false });
}
