import { pathToFileURL } from 'node:url';

export async function requireUnpublishedNpm(name, version, fetchRegistry = fetch) {
  if (!/^(@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('An exact package name and stable version are required');
  }
  const url = `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
  const response = await fetchRegistry(url, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return;
  if (response.status === 200) throw new Error(`${name}@${version} is already published`);
  throw new Error(`Cannot establish publication availability: registry HTTP ${response.status}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await requireUnpublishedNpm(process.argv[2] ?? '', process.argv[3] ?? '');
}
