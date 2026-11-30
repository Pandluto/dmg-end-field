import { persistentLocalStorage, persistentWorkspaceStorage } from '../storage/persistentStorage';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';

export const TIMELINE_CATALOG = 'timeline.official-data-version';
let latestVersion = '';

export function latestCatalogVersion() { return latestVersion; }
export function setLatestCatalogVersion(version: string) { latestVersion = version; }
export function timelineCatalogVersion() { return persistentWorkspaceStorage.getItem(TIMELINE_CATALOG) || ''; }
function catalogKey(key: string, version: string) { return `official/${version}/${key}`; }

export function hasCatalog(version: string) {
  return OFFICIAL_LIBRARY_KEYS.every(key => persistentLocalStorage.getItem(catalogKey(key, version)) !== null);
}

const ORIGINAL_VERSION = 'official/original-version';
export async function rememberOriginalCatalog(version: string) {
  if (persistentLocalStorage.getItem(ORIGINAL_VERSION)) return;
  persistentLocalStorage.setItem(ORIGINAL_VERSION, version);
  await persistentLocalStorage.flush();
}

type Records = Record<string, unknown>;
function records(value: unknown): Records {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Records : {};
}

// Keep user-created entries available in new workspaces. An entry removed by
// the publisher is distinguishable from a private entry if its baseline exists.
function includePrivateEntries(current: Records, local: Records, original: Records, children: string[]): Records {
  const merged = { ...current };
  for (const [id, value] of Object.entries(local)) {
    if (!Object.prototype.hasOwnProperty.call(current, id)) {
      if (!Object.prototype.hasOwnProperty.call(original, id)) merged[id] = value;
      continue;
    }
    const [child, ...rest] = children;
    const privateChildren = child && records(value)[child];
    if (privateChildren) {
      const entry = records(current[id]);
      merged[id] = { ...entry, [child]: includePrivateEntries(records(entry[child]),
        records(privateChildren), records(records(original[id])[child]), rest) };
    }
  }
  return merged;
}

const combined = new Map<string, { official: string; local: string; base: string | null; result: string }>();
export function readCatalogItem(key: string, version = timelineCatalogVersion()): string | null {
  const local = persistentLocalStorage.getItem(key);
  if (!version || !OFFICIAL_LIBRARY_KEYS.some(k => k === key)) return local;
  const official = persistentLocalStorage.getItem(catalogKey(key, version));
  if (!official || !local) return official ?? local;
  const original = persistentLocalStorage.getItem(ORIGINAL_VERSION);
  const base = original && persistentLocalStorage.getItem(catalogKey(key, original));
  if (base === local || official === local) return official;
  const cached = combined.get(key);
  if (cached?.official === official && cached.local === local && cached.base === base) return cached.result;
  let result = official;
  try {
    const current = records(JSON.parse(official));
    const privateData = records(JSON.parse(local));
    const baseline = records(JSON.parse(base || '{}'));
    if (key === OFFICIAL_LIBRARY_KEYS[2]) {
      result = JSON.stringify({ ...current, gearSets: includePrivateEntries(records(current.gearSets),
        records(privateData.gearSets), records(baseline.gearSets), ['equipments']) });
    } else {
      result = JSON.stringify(includePrivateEntries(current, privateData, baseline,
        key === OFFICIAL_LIBRARY_KEYS[3] ? ['items', 'effects'] : []));
    }
  } catch { /* A malformed private library remains in its original storage. */ }
  combined.set(key, { official, local, base, result });
  return result;
}

export async function storeOfficialCatalog(version: string, local: Record<string, unknown>) {
  const entries = OFFICIAL_LIBRARY_KEYS.map(key => {
    const value = typeof local[key] === 'string' ? JSON.parse(local[key]) : local[key];
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) throw new Error('官方资料缺少有效的资料库。');
    const name = catalogKey(key, version);
    const serialized = JSON.stringify(value);
    const previous = persistentLocalStorage.getItem(name);
    if (previous !== null && previous !== serialized) throw new Error('同一版本的官方资料内容不一致。');
    return [name, serialized] as const;
  });
  // Always queue all four on retry, including after an unsuccessful disk flush.
  for (const [name, serialized] of entries) persistentLocalStorage.setItem(name, serialized);
  await persistentLocalStorage.flush();
}
