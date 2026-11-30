import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { zipSync } from 'fflate';
import { webDatabase, type SqlPrimitive } from '../database/webDatabase';
import { activeSlot, DATA_CACHE, IMAGE_CACHE, slotCache } from '../resources/releaseCache';
import { readInstalledResourcePackageFile } from '../resources/resourcePackage';
import { persistentLocalStorage } from '../storage/persistentStorage';
import { latestCatalogVersion, setLatestCatalogVersion } from './officialCatalog';
import { restoreOfficialCatalog } from './localDataPackages';
import { updateOfficialData } from './updateOfficialData';

const origin = 'https://update.test/';
const url = (input: string | Request | URL) => new URL(input instanceof Request ? input.url : String(input), origin);
const hash = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const dataPath = 'data/default-local-data.json';
const imagePath = 'assets/images/test.png';
const image = Uint8Array.of(1, 2, 3);
const zip = zipSync({ 'images/test.png': image });
const archive = JSON.parse(readFileSync('public/data/default-local-data.json', 'utf8'));
const [first, second] = archive.timelineArchives;
archive.timelineArchives = [first, second];
const data = new TextEncoder().encode(JSON.stringify(archive));
const version = '20261128.test';
const dataManifest = { schemaVersion: 1, packageId: 'dmg-end-field-core-data', version, totalBytes: data.length,
  files: [{ path: dataPath, size: data.length, sha256: hash(data) }] };
const imageManifest = { schemaVersion: 1, packageId: 'dmg-end-field-image-pack', version, totalBytes: image.length,
  files: [{ path: imagePath, size: image.length, sha256: hash(image) }],
  archive: { path: 'images.zip', fileName: 'images.zip', size: zip.length, sha256: hash(zip) } };

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE local_data_packages (storage_scope TEXT, package_id TEXT, archive_json TEXT);
  CREATE TABLE data_packages (package_id TEXT PRIMARY KEY, version TEXT, manifest_json TEXT, installed_at INTEGER, verified_at INTEGER, byte_size INTEGER);
  CREATE TABLE timeline_archives (archive_id TEXT PRIMARY KEY, library TEXT, label TEXT, bundle_json TEXT, payload_hash TEXT, summary_json TEXT, node_count INTEGER, created_at TEXT);
`);
const legacyVersion = '20261127.test';
const legacyPackage = 'web-lts-official-' + legacyVersion;
db.prepare('INSERT INTO local_data_packages VALUES (?, ?, ?)').run('share', legacyPackage, JSON.stringify(archive));
const insert = db.prepare('INSERT INTO timeline_archives (archive_id, library, label, bundle_json) VALUES (?, ?, ?, ?)');
insert.run(first.archiveId, 'local', '我的排轴', 'user bytes');
insert.run(second.archiveId, 'shared', '已保存示例', 'existing bytes');

const previous = { query: webDatabase.query, execute: webDatabase.execute, fetch: globalThis.fetch,
  flush: persistentLocalStorage.flush, local: persistentLocalStorage.entries(), latest: latestCatalogVersion() };
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
const cacheStores = new Map<string, Map<string, Response>>();
let failPublish = true;
let failExample = true;
let fileDownloads = 0;
try {
  Object.defineProperty(globalThis, 'window', { configurable: true,
    value: Object.assign(new EventTarget(), { location: new URL(origin) }) });
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: {
    has: async (name: string) => cacheStores.has(name),
    delete: async (name: string) => cacheStores.delete(name),
    async open(name: string) {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      const entries = cacheStores.get(name)!;
      return {
        keys: async () => [...entries.keys()].map(key => new Request(key)),
        match: async (key: string | Request) => entries.get(url(key).href)?.clone(),
        put: async (key: string | Request, response: Response) => {
          if (failPublish && url(key).pathname === '/__dmg_official_active') throw new Error('pointer write failed');
          entries.set(url(key).href, response.clone());
        },
      };
    },
  } });
  globalThis.fetch = async input => {
    switch (url(input).pathname) {
      case '/web-data-manifest.json': return Response.json(dataManifest);
      case '/web-image-manifest.json': return Response.json(imageManifest);
      case '/' + dataPath: fileDownloads++; return new Response(data);
      case '/images.zip': return new Response(new Uint8Array(zip).buffer);
      default: return new Response(null, { status: 404 });
    }
  };
  webDatabase.query = async <T extends Record<string, SqlPrimitive>>(sql: string, bind: SqlPrimitive[] = []) =>
    db.prepare(sql).all(...bind as Array<string | number>) as T[];
  webDatabase.execute = async (sql, bind = []) => {
    if (failExample && sql.includes('INSERT INTO timeline_archives')) throw new Error('example write failed');
    return { changes: Number(db.prepare(sql).run(...bind as Array<string | number>).changes) };
  };
  persistentLocalStorage.flush = async () => {};
  setLatestCatalogVersion('');
  db.prepare('INSERT INTO app_meta VALUES (?, ?)').run('active_local_data_package', 'share:' + legacyPackage);
  await (await caches.open(DATA_CACHE)).put(dataPath, new Response('legacy data'));
  await (await caches.open(IMAGE_CACHE)).put(imagePath, new Response('legacy image'));
  await (await caches.open('private-test-cache')).put('/mine', new Response('mine'));
  await assert.rejects(updateOfficialData(), /pointer write failed/);
  assert.equal(latestCatalogVersion(), '');
  assert.equal(await activeSlot(), undefined);
  assert.equal(await caches.has(DATA_CACHE), true);
  assert.equal(await caches.has(IMAGE_CACHE), true);
  await restoreOfficialCatalog(legacyVersion);
  assert.equal(latestCatalogVersion(), '', 'reopening after a failed migration cannot enable a staged release');
  assert.equal(db.prepare('SELECT count(*) AS n FROM timeline_archives').get()!.n, 2);

  failPublish = false;
  await assert.rejects(updateOfficialData(), /示例排轴尚未导入完成/);
  assert.equal(await activeSlot(), 'a');
  assert.equal(await caches.has(DATA_CACHE), false);
  assert.equal(await caches.has(IMAGE_CACHE), false);
  assert.equal(await caches.has('private-test-cache'), true);
  assert.equal(db.prepare('SELECT count(*) AS n FROM local_data_packages').get()!.n, 1);
  failExample = false;
  const downloadsBeforeRetry = fileDownloads;
  await updateOfficialData();
  assert.equal(fileDownloads, downloadsBeforeRetry);
  const rows = db.prepare('SELECT archive_id, bundle_json FROM timeline_archives').all();
  assert.equal(rows.length, 3);
  assert.equal(rows.find(row => row.archive_id === first.archiveId)!.bundle_json, 'user bytes');
  assert.equal(rows.find(row => row.archive_id === second.archiveId)!.bundle_json, 'existing bytes');
  const example = JSON.parse(String(rows.find(row => row.archive_id === 'official-' + first.archiveId)!.bundle_json));
  assert.equal(example.snapshots[0].payload.officialDataVersion, version);

  const operatorKey = 'def.operator-editor.library.v1';
  const officialKey = `official/${version}/${operatorKey}`;
  persistentLocalStorage.setItem(officialKey, '{}');
  await updateOfficialData();
  assert.equal(persistentLocalStorage.getItem(officialKey), JSON.stringify(archive.storage.local[operatorKey]));
  const dataCache = await caches.open(slotCache(DATA_CACHE, 'a'));
  await dataCache.put(dataPath, new Response('damaged data'));
  await assert.rejects(readInstalledResourcePackageFile(dataPath), /校验失败/);
  await updateOfficialData();
  assert.equal(await activeSlot(), 'b');
  assert.equal(hash((await readInstalledResourcePackageFile(dataPath)).bytes), hash(data));

  const images = await caches.open(slotCache(IMAGE_CACHE, 'b'));
  const cached = await images.match(imagePath);
  await images.put(imagePath, new Response(Uint8Array.of(3, 2, 1), { headers: cached!.headers }));
  await updateOfficialData();
  assert.equal(await activeSlot(), 'a');
  const repaired = await (await caches.open(slotCache(IMAGE_CACHE, 'a'))).match(imagePath);
  assert.deepEqual(new Uint8Array(await repaired!.arrayBuffer()), image);
  assert.equal(db.prepare('SELECT count(*) AS n FROM timeline_archives').get()!.n, 3);
} finally {
  webDatabase.query = previous.query;
  webDatabase.execute = previous.execute;
  globalThis.fetch = previous.fetch;
  setLatestCatalogVersion(previous.latest);
  persistentLocalStorage.clear();
  for (const [key, value] of previous.local) persistentLocalStorage.setItem(key, value);
  persistentLocalStorage.flush = previous.flush;
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  if (oldCaches) Object.defineProperty(globalThis, 'caches', oldCaches);
  else Reflect.deleteProperty(globalThis, 'caches');
  db.close();
}
