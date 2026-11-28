import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { zipSync } from 'fflate';
import { webDatabase, type SqlPrimitive } from '../database/webDatabase';
import {
  installDefaultImagePackage,
  readInstalledImagePackage,
  removeDefaultImagePackage,
  verifyInstalledImagePackageCache,
  type ImageInstallProgress,
  type ImagePackageManifest,
} from './imagePackage';
import { fetchCurrentResourceRelease } from './resourceChannel';

const origin = 'https://images.test';
const legacyPackageId = 'dmg-end-field-image-pack';
const oldImages = new Map([
  ['assets/images/旧角色.png', Uint8Array.of(1, 2, 3)],
  ['assets/images/旧武器.png', Uint8Array.of(4, 5, 6)],
]);
const newImages = new Map(Array.from({ length: 67 }, (_, index) => (
  [`assets/images/新增-${index}.png`, Uint8Array.from({ length: 23 + index }, (_, byte) => byte + index)] as const
)));

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function fixture(version: string, images: Map<string, Uint8Array>) {
  const archive = zipSync(Object.fromEntries(Array.from(images, ([path, bytes]) => [path.replace(/^assets\//, ''), bytes])), { level: 0 });
  const files = Array.from(images, ([path, bytes]) => ({ path, size: bytes.byteLength, sha256: sha256(bytes) }));
  const partSize = Math.ceil(archive.byteLength / 6);
  const parts = new Map(Array.from({ length: 6 }, (_, index) => (
    [`resources/${version}/images.part-${index + 1}`, archive.slice(index * partSize, (index + 1) * partSize)] as const
  )));
  const manifest: ImagePackageManifest = {
    schemaVersion: 1, packageId: legacyPackageId, version, generatedAt: '2026-11-28T00:00:00Z', releaseTag: version,
    files, totalBytes: files.reduce((total, entry) => total + entry.size, 0),
    archive: {
      path: `resources/${version}/images.zip`, fileName: 'images.zip', sha256: sha256(archive), size: archive.byteLength,
      parts: Array.from(parts, ([path, bytes]) => ({ path, fileName: path.split('/').at(-1)!, size: bytes.byteLength, sha256: sha256(bytes) })),
    },
  };
  return { images, manifest, parts, fileHashes: new Map(files.map(({ path, sha256 }) => [path, sha256])) };
}

const base = fixture('old-image-package', oldImages);
const update = fixture('new-image-package', new Map([...oldImages, ...newImages]));
const followupImage = 'assets/images/下一版.png';
const followup = fixture('later-image-package', new Map([...update.images, [followupImage, Uint8Array.of(7, 8, 9)]]));
const replacement = fixture('replacement-image-package', new Map([
  ...followup.images,
  [[...oldImages.keys()][0], Uint8Array.of(3, 2, 1)],
  ['assets/images/更多新增.png', Uint8Array.of(9, 10)],
]));
let available = base;
const responses = new Map<string, Response>();
const puts: string[] = [];
const imageRequests: string[] = [];
const archiveRequests: string[] = [];
let invalidImage: string | undefined;
let unavailableImage: string | undefined;
let unavailableArchive = false;
let failedPut: string | undefined;
let failedMetadata = false;

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE data_packages (
  package_id TEXT PRIMARY KEY, version TEXT NOT NULL, manifest_json TEXT NOT NULL,
  installed_at INTEGER NOT NULL, verified_at INTEGER NOT NULL, byte_size INTEGER NOT NULL
) STRICT;`);
const original = { query: webDatabase.query, execute: webDatabase.execute, batch: webDatabase.batch, fetch: globalThis.fetch };
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');

function urlFor(input: string | Request | URL): string {
  return new URL(input instanceof Request ? input.url : String(input), origin).href;
}

function legacyRow() {
  return db.prepare('SELECT * FROM data_packages WHERE package_id = ?').get(legacyPackageId);
}

async function offer(release: ReturnType<typeof fixture>) {
  available = release;
  await fetchCurrentResourceRelease({ fresh: true });
  puts.length = imageRequests.length = archiveRequests.length = 0;
}

webDatabase.query = async <T extends Record<string, SqlPrimitive>>(sql: string, bind: SqlPrimitive[] = []) => (
  db.prepare(sql).all(...bind as Array<string | number>) as T[]
);
webDatabase.execute = async (sql, bind = []) => {
  if (failedMetadata) throw new Error('test metadata write failed');
  return { changes: Number(db.prepare(sql).run(...bind as Array<string | number>).changes) };
};
webDatabase.batch = async (statements) => {
  db.exec('BEGIN');
  try {
    const statementChanges = [];
    for (const { sql, bind } of statements) statementChanges.push((await webDatabase.execute(sql, bind)).changes);
    db.exec('COMMIT');
    return { changes: statementChanges.reduce((total, changes) => total + changes, 0), statementChanges };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
};

Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { href: `${origin}/` } } });
Object.defineProperty(globalThis, 'caches', { configurable: true, value: {
  async open() {
    return {
      async keys() { return [...responses.keys()].map((url) => new Request(url)); },
      async match(input: string | Request) { return responses.get(urlFor(input))?.clone(); },
      async put(input: string, response: Response) {
        const url = urlFor(input);
        if (url === failedPut) throw new Error('test cache write failed');
        puts.push(url);
        responses.set(url, response);
      },
    };
  },
  async delete() { responses.clear(); return true; },
} });

globalThis.fetch = async (input) => {
  const url = new URL(urlFor(input));
  const path = decodeURIComponent(url.pathname.slice(1));
  if (path === 'resources/stable.json') return new Response('Not Found', { status: 404 });
  if (path === 'web-data-manifest.json') return Response.json({});
  if (path === 'web-image-manifest.json') return Response.json(available.manifest);
  const part = available.parts.get(path);
  if (part) {
    archiveRequests.push(path);
    if (unavailableArchive) throw new Error('test offline');
    return new Response(Uint8Array.from(part));
  }
  const image = available.images.get(path);
  if (image) {
    imageRequests.push(path);
    assert.equal(url.searchParams.get('sha256'), available.fileHashes.get(path));
    if (path === unavailableImage) return new Response('Not Found', { status: 404 });
    const bytes = path === invalidImage ? new Uint8Array(image.length) : Uint8Array.from(image);
    // Fetch exposes decoded bytes even when the HTTP headers describe a shorter wire body.
    return new Response(bytes, { headers: { 'Content-Length': '1', 'Content-Encoding': 'gzip' } });
  }
  throw new Error(`Unexpected image package request: ${url.pathname}`);
};

try {
  await offer(base);
  const oldInstalled = await installDefaultImagePackage();
  assert.equal(oldInstalled.version, base.manifest.version);
  assert.deepEqual(archiveRequests, [...base.parts.keys()]);
  assert.deepEqual(imageRequests, []);
  const oldRow = legacyRow();
  assert.ok(oldRow);

  await offer(update);
  const progress: ImageInstallProgress[] = [];
  const installed = await installDefaultImagePackage((event) => progress.push(event));
  assert.equal(installed.version, update.manifest.version);
  assert.deepEqual(await readInstalledImagePackage(), installed);
  assert.deepEqual(legacyRow(), oldRow, 'a rolled-back frontend still reads its original SQLite row');
  assert.equal(await verifyInstalledImagePackageCache(oldInstalled), true);
  assert.deepEqual(new Set(imageRequests), new Set(newImages.keys()));
  assert.equal(imageRequests.length, 67);
  assert.deepEqual(archiveRequests, []);
  assert.deepEqual(puts, [...newImages.keys()].map(urlFor));
  const expectedBytes = [...newImages.values()].reduce((total, image) => total + image.byteLength, 0);
  assert.equal(progress.at(-1)?.downloadedBytes, expectedBytes);
  assert.equal(progress.at(-1)?.totalBytes, expectedBytes);

  const newUrl = urlFor([...newImages.keys()][0]);
  const newResponse = responses.get(newUrl)!;
  responses.delete(newUrl);
  assert.equal((await readInstalledImagePackage())?.version, base.manifest.version, 'cache eviction falls back to the still-complete legacy package');
  responses.set(newUrl, newResponse);

  await offer(followup);
  unavailableImage = followupImage;
  unavailableArchive = true;
  await assert.rejects(installDefaultImagePackage(), /test offline/);
  assert.deepEqual(await readInstalledImagePackage(), installed);
  assert.deepEqual(puts, [], 'failed network and archive attempts never publish files');

  await offer(followup);
  unavailableImage = undefined;
  unavailableArchive = false;
  invalidImage = followupImage;
  const afterFallback = await installDefaultImagePackage();
  assert.equal(afterFallback.version, followup.manifest.version);
  assert.deepEqual(archiveRequests, [...followup.parts.keys()]);
  assert.deepEqual(puts, [urlFor(followupImage)], 'archive recovery also publishes only the additions');
  assert.deepEqual(legacyRow(), oldRow);
  assert.equal(await verifyInstalledImagePackageCache(oldInstalled), true);
  assert.deepEqual(await readInstalledImagePackage(), afterFallback);

  db.prepare('UPDATE data_packages SET installed_at = installed_at + 1 WHERE package_id = ?').run(legacyPackageId);
  assert.equal((await readInstalledImagePackage())?.version, base.manifest.version, 'a fresh legacy write invalidates stale incremental metadata');
  db.prepare('UPDATE data_packages SET installed_at = ? WHERE package_id = ?').run(oldInstalled.installedAt, legacyPackageId);

  await offer(base);
  invalidImage = undefined;
  assert.equal((await installDefaultImagePackage()).version, base.manifest.version);
  assert.equal((await readInstalledImagePackage())?.version, base.manifest.version);
  assert.deepEqual(archiveRequests, [...base.parts.keys()]);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_packages').get()?.count, 1, 'an explicit resource rollback clears the newer record');

  await offer(update);
  failedPut = urlFor([...newImages.keys()][1]);
  await assert.rejects(installDefaultImagePackage(), /test cache write failed/);
  failedPut = undefined;
  assert.deepEqual(puts, [urlFor([...newImages.keys()][0])]);
  assert.equal((await readInstalledImagePackage())?.version, base.manifest.version);

  await offer(update);
  failedMetadata = true;
  await assert.rejects(installDefaultImagePackage(), /test metadata write failed/);
  failedMetadata = false;
  assert.equal((await readInstalledImagePackage())?.version, base.manifest.version);
  assert.equal(await verifyInstalledImagePackageCache(oldInstalled), true);

  const originalUrl = urlFor([...oldImages.keys()][0]);
  const originalImage = responses.get(originalUrl)!;
  responses.set(originalUrl, new Response(Uint8Array.of(0, 0, 0), { headers: originalImage.headers }));
  await offer(update);
  assert.equal((await installDefaultImagePackage()).version, update.manifest.version);
  assert.deepEqual(archiveRequests, [...update.parts.keys()], 'matching headers alone do not make corrupt old bytes reusable');
  assert.deepEqual(imageRequests, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_packages').get()?.count, 1);

  await offer(followup);
  await installDefaultImagePackage();
  await offer(replacement);
  assert.equal((await installDefaultImagePackage()).version, replacement.manifest.version);
  assert.deepEqual(archiveRequests, [...replacement.parts.keys()], 'an existing path with a new SHA requires the full installer');
  assert.deepEqual(imageRequests, []);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_packages').get()?.count, 1);
  await offer(update);
  await installDefaultImagePackage();
  await offer(followup);
  await installDefaultImagePackage();
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_packages').get()?.count, 2);
  await removeDefaultImagePackage();
  assert.equal(await readInstalledImagePackage(), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM data_packages').get()?.count, 0);
  assert.equal(responses.size, 0);
} finally {
  globalThis.fetch = async () => { throw new Error('clear resource context'); };
  await fetchCurrentResourceRelease({ fresh: true }).catch(() => undefined);
  globalThis.fetch = original.fetch;
  webDatabase.query = original.query;
  webDatabase.execute = original.execute;
  webDatabase.batch = original.batch;
  db.close();
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else delete (globalThis as { window?: Window }).window;
  if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
  else delete (globalThis as { caches?: CacheStorage }).caches;
}

console.log('Incremental image installation and offline legacy compatibility: PASS');
