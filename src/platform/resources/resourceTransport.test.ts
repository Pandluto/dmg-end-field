import assert from 'node:assert/strict';
import { fetchCurrentResourceRelease } from './resourceChannel';
import { sha256Hex } from './resourceIntegrity';
import {
  getOfficialResourceTransportId,
  installOfficialResourceTransport,
  resetOfficialResourceTransportForTests,
  resolveOfficialResourcePath,
} from './resourceTransport';

const originalFetch = globalThis.fetch;
resetOfficialResourceTransportForTests();
assert.equal(getOfficialResourceTransportId(), 'web-same-origin');

const requests: string[] = [];
const restore = installOfficialResourceTransport({
  id: 'fixed-loopback-proxy',
  resolve: (path) => `/__official_resources__/${path}`,
  fallbackToBundledOnUnavailable: true,
});

globalThis.fetch = async (input) => {
  const url = String(input);
  requests.push(url);
  if (url.includes('/__official_resources__/resources/stable.json')) {
    throw new TypeError('upstream unavailable');
  }
  if (url.includes('web-data-manifest.json')) {
    return Response.json({ version: 'bundled-data' });
  }
  if (url.includes('web-image-manifest.json')) {
    return Response.json({ version: 'bundled-images' });
  }
  return new Response('Not Found', { status: 404 });
};

try {
  assert.equal(
    resolveOfficialResourcePath('resources/stable.json'),
    '/__official_resources__/resources/stable.json',
  );
  const context = await fetchCurrentResourceRelease({ fresh: true });
  assert.equal(context.legacy, true);
  assert.equal(context.source, 'bundled');
  assert.deepEqual(context.dataManifest, { version: 'bundled-data' });
  assert.deepEqual(context.imageManifest, { version: 'bundled-images' });
  assert.ok(requests.some((url) => url.includes('/__official_resources__/resources/stable.json')));
  assert.ok(requests.some((url) => url.includes('web-data-manifest.json')));
} finally {
  globalThis.fetch = originalFetch;
  restore();
  resetOfficialResourceTransportForTests();
}

assert.equal(getOfficialResourceTransportId(), 'web-same-origin');

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const fixtureFiles = new Map<string, Uint8Array>();
const describe = async (name: string, value: unknown) => {
  const path = `resources/releases/cache-test/${name}`;
  const bytes = encode(value);
  fixtureFiles.set(`/${path}`, bytes);
  return { path, sha256: await sha256Hex(bytes), size: bytes.byteLength };
};
const dataManifest = await describe('web-data-manifest.json', { version: 'example-data' });
const imageManifest = await describe('web-image-manifest.json', { version: 'example-images' });
const deploymentManifest = await describe('resource-release-manifest.json', {
  type: 'dmg.resource-deployment.v1',
  schemaVersion: 1,
  releaseVersion: 'cache-test',
  rootSha256: '0'.repeat(64),
  delivery: { dataManifest, imageManifest },
});
const channel = {
  type: 'dmg.resource-channel.v1',
  schemaVersion: 1,
  channel: 'stable',
  releaseVersion: 'cache-test',
  publishedAt: '2026-01-01T00:00:00Z',
  releaseManifest: deploymentManifest,
};
const observed: Array<{ url: URL; cache: RequestCache | undefined }> = [];
globalThis.fetch = async (input, options) => {
  const url = new URL(String(input), 'https://resources.test');
  observed.push({ url, cache: options?.cache });
  if (url.pathname === '/resources/stable.json') return Response.json(channel);
  const bytes = fixtureFiles.get(url.pathname);
  if (!bytes) return new Response(null, { status: 404 });
  if (url.pathname.endsWith('/web-image-manifest.json')
    && observed.filter(({ url: previous }) => previous.pathname === url.pathname).length === 1) {
    return Response.json({ version: 'bad cached body' });
  }
  return new Response(new Uint8Array(bytes).buffer, {
    // Fetch exposes a decoded response body even when transport headers differ.
    headers: { 'Content-Encoding': 'gzip', 'Content-Length': '999999999' },
  });
};

try {
  const first = await fetchCurrentResourceRelease({ fresh: true });
  const second = await fetchCurrentResourceRelease({ fresh: true });
  assert.deepEqual(first.imageManifest, { version: 'example-images' });
  assert.deepEqual(second.dataManifest, { version: 'example-data' });
  const channelRequests = observed.filter(({ url }) => url.pathname === '/resources/stable.json');
  assert.deepEqual(channelRequests.map(({ cache }) => cache), ['no-store', 'no-store']);
  assert.notEqual(channelRequests[0].url.href, channelRequests[1].url.href);
  for (const descriptor of [deploymentManifest, dataManifest, imageManifest]) {
    const requestsForFile = observed.filter(({ url }) => url.pathname === `/${descriptor.path}`);
    assert.deepEqual(
      requestsForFile.map(({ cache }) => cache),
      descriptor === imageManifest ? ['default', 'reload', 'default'] : ['default', 'default'],
    );
    assert.ok(requestsForFile.every(({ url }) => url.search === `?sha256=${descriptor.sha256}`));
  }
} finally {
  globalThis.fetch = originalFetch;
}

console.log('Official resource transport and bundled fallback contract: PASS');
