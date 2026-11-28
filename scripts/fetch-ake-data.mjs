import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

const origin = 'https://data.akedata.wiki/';
const requiredTables = [
  'CharacterTable', 'CharGrowthTable', 'CharacterPotentialTable', 'PotentialTalentEffectTable',
  'I18nTextTable_CN', 'SkillPatchTable', 'ItemTable', 'EquipTable', 'EquipSuitTable',
  'WeaponBasicTable', 'WeaponUpgradeTemplateTable',
];
const { values } = parseArgs({ options: {
  version: { type: 'string' }, output: { type: 'string', default: 'data/ake-cache' },
  'expect-version': { type: 'string' }, manifest: { type: 'string' }, index: { type: 'string' },
} });
const md5 = bytes => createHash('md5').update(bytes).digest('hex');
const headers = { Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'Mozilla/5.0 (compatible; DMG-Endfield-DataSync/1.0)' };

async function request(relative, method = 'GET') {
  if (!relative.split('/').every(segment => /^[A-Za-z0-9_.@-]+$/.test(segment) && segment !== '..' && segment !== '.')) {
    throw new Error('Unsafe AKEData path: ' + relative);
  }
  const url = new URL(relative, origin);
  for (let attempt = 0; ; attempt += 1) {
    try {
      const response = await fetch(url, { method, headers, redirect: 'error', signal: AbortSignal.timeout(90000) });
      if (response.ok) return response;
      if (attempt < 2 && (response.status === 429 || response.status >= 500)) continue;
      throw new Error(`AKEData ${method} ${relative}: HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 2 || error.message.startsWith('AKEData ')) throw error;
    }
  }
}

async function manifestInput(file, relative) {
  const payload = file ? await readFile(file) : Buffer.from(await (await request(relative)).arrayBuffer());
  return JSON.parse(payload);
}

const manifest = await manifestInput(values.manifest, 'manifest.json');
const index = await manifestInput(values.index, 'asset-sync-index.json');
const id = values.version ?? manifest.latest;
const selected = manifest.versions?.find(row => row.id === id);
if (!selected || !/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(id)) throw new Error('Unknown AKEData version: ' + id);
if (values['expect-version'] && id !== values['expect-version']) throw new Error('Unexpected AKEData version: ' + id);
if (!index.datasets?.images?.files || !index.datasets?.json?.files) throw new Error('Incomplete asset-sync-index.json');
const destination = path.resolve(values.output, id);
await mkdir(destination, { recursive: true });

function verify(bytes, expected) {
  return (expected.size === undefined || bytes.length === expected.size) && md5(bytes) === expected.md5;
}

async function save(file, bytes) {
  const target = path.join(destination, file);
  const temporary = target + '.' + process.pid + '.partial';
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function downloadTable(name) {
  const file = name + '.json';
  const relative = selected.tableCfgPath + '/' + file;
  const dataset = index.datasets.json;
  const indexed = dataset.files[relative] ?? (relative.startsWith(dataset.root + '/')
    ? dataset.files[relative.slice(dataset.root.length + 1)] : undefined);
  // Versioned TableCfg usually sits outside the rolling Json asset index.
  // Its static object ETag is an MD5, so it supplies the same byte check.
  const expected = indexed
    ? { md5: indexed.md5.toLowerCase(), size: indexed.size, integrity: 'asset-sync-index' }
    : await request(relative, 'HEAD').then(response => ({
      md5: response.headers.get('etag')?.replace(/^"|"$/g, '').toLowerCase(),
      size: Number(response.headers.get('content-length')) || undefined,
      integrity: 'TableCfg ETag',
    }));
  if (!/^[a-f0-9]{32}$/.test(expected.md5 ?? '')) throw new Error('No verifiable source MD5 for ' + relative);
  const existing = await readFile(path.join(destination, file)).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing && verify(existing, expected)) return { file, ...expected, status: 'verified-cache' };
  const bytes = Buffer.from(await (await request(relative)).arrayBuffer());
  if (!verify(bytes, expected)) throw new Error('MD5 or size mismatch for ' + relative);
  await save(file, bytes);
  return { file, ...expected, status: 'downloaded' };
}

const tables = [];
for (let i = 0; i < requiredTables.length; i += 3) {
  tables.push(...await Promise.all(requiredTables.slice(i, i + 3).map(downloadTable)));
}
const json = value => JSON.stringify(value, null, 2) + '\n';
await save('asset-sync-index.json', json(index));
await save('manifest.json', json({ ...manifest, upstreamLatest: manifest.latest, latest: id }));
await save('fetch-report.json', json({ version: id, tableCfgPath: selected.tableCfgPath, tables }));
console.log(JSON.stringify({ version: id, output: destination, tables }));
