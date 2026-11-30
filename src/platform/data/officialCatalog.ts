import { persistentLocalStorage, persistentWorkspaceStorage } from '../storage/persistentStorage';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { sha256Hex } from '../resources/resourceIntegrity';

export const AVAILABLE_CATALOG = Symbol('available catalog');
export type CatalogSelection = string | typeof AVAILABLE_CATALOG;
export const TIMELINE_CATALOG = 'timeline.official-data-version';
let latestVersion = '';

export function latestCatalogVersion() { return latestVersion; }
export function setLatestCatalogVersion(version: string) { latestVersion = version; }
export function timelineCatalogVersion() { return persistentWorkspaceStorage.getItem(TIMELINE_CATALOG) || ''; }
function catalogKey(key: string, version: string) { return `official/${version}/${key}`; }
const portableKey = (version: string) => `timeline-file/catalog/${version}`;

export async function storePortableTimelineCatalog(libraries: Record<string, unknown>): Promise<string> {
  const serialized = JSON.stringify(Object.fromEntries(OFFICIAL_LIBRARY_KEYS.map(key => [key, records(libraries[key])])));
  const version = `timeline-file-${await sha256Hex(new TextEncoder().encode(serialized))}`;
  persistentLocalStorage.setItem(portableKey(version), serialized);
  await persistentLocalStorage.flush();
  return version;
}

function portableCatalog(version: string): Records | undefined {
  if (!version.startsWith('timeline-file-')) return undefined;
  const raw = persistentLocalStorage.getItem(portableKey(version));
  return raw ? parsed(raw) : undefined;
}

export function hasCatalog(version: string) {
  if (version.startsWith('timeline-file-')) return Boolean(portableCatalog(version));
  // Older timelines appended a private-view hash to their official release.
  const [release] = version.split('~');
  return OFFICIAL_LIBRARY_KEYS.every(key => persistentLocalStorage.getItem(catalogKey(key, release)) !== null);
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

const LEGACY_VIEW = 'catalog-view/legacy-libraries';
export function hasReleaseView(version: string) { return persistentLocalStorage.getItem(`catalog-view/${version}`) !== null; }

// Old mounted Buffs used copied names. Their former view can identify the
// original library entry even after its name changes in the live editor.
export function previousTimelineBuffLibrary(): string | null {
  const view = timelineCatalogVersion();
  return persistentLocalStorage.getItem(`catalog-view/${view || 'legacy-libraries'}/${OFFICIAL_LIBRARY_KEYS[3]}`);
}

// An unversioned timeline keeps the effective official values it had before
// migration. Membership comes from the official release, never the private snapshot.
function mergeEntries(published: Records, local: Records, original: Records, latest: Records,
  children: readonly string[], captured?: Records): Records {
  const result: Records = {};
  for (const [id, official] of Object.entries(published)) {
    if (captured && !Object.prototype.hasOwnProperty.call(captured, id)) continue;
    const value = captured ? captured[id] : official;
    const [child, ...rest] = children;
    if (child) {
      result[id] = { ...records(value), [child]: mergeEntries(records(records(official)[child]),
        records(records(local[id])[child]), records(records(original[id])[child]),
        records(records(latest[id])[child]), rest, captured && records(records(value)[child])) };
    } else result[id] = value;
  }
  for (const [id, value] of Object.entries(local)) {
    if (!Object.prototype.hasOwnProperty.call(published, id) && !Object.prototype.hasOwnProperty.call(original, id) && !Object.prototype.hasOwnProperty.call(latest, id)) result[id] = value;
  }
  return result;
}

const parsed = (raw: string | null) => records(JSON.parse(raw || '{}'));
type CachedLibrary = { inputs: (string | null)[]; result: string };
const combined = new Map<string, CachedLibrary>();

export function readCatalogItem(key: string, selection: CatalogSelection = timelineCatalogVersion()): string | null {
  const local = persistentLocalStorage.getItem(key);
  if (!OFFICIAL_LIBRARY_KEYS.some(k => k === key)) return local;
  if (typeof selection === 'string') {
    const frozen = portableCatalog(selection);
    if (frozen) return JSON.stringify(frozen[key] ?? {});
  }
  const latest = persistentLocalStorage.getItem(catalogKey(key, latestVersion));
  const originalVersion = persistentLocalStorage.getItem(ORIGINAL_VERSION);
  const original = originalVersion && persistentLocalStorage.getItem(catalogKey(key, originalVersion));
  const version = selection === AVAILABLE_CATALOG ? latestVersion : selection.split('~')[0];
  const legacy = !version && !!latestVersion && hasLegacyLibraries();
  const official = legacy ? original ?? latest : persistentLocalStorage.getItem(catalogKey(key, version));
  if (!official) return local;
  const captured = legacy ? persistentLocalStorage.getItem(`${LEGACY_VIEW}/${key}`) ?? '{}' : null;
  if (!legacy && (!local || local === original || local === official)) return official;
  const inputs = [official, local, original, latest, captured];
  const cacheKey = key + '/' + version;
  const cached = combined.get(cacheKey);
  if (cached && inputs.every((v, i) => cached.inputs[i] === v)) return cached.result;
  try {
    const pub = parsed(official), live = parsed(local), base = parsed(original), next = parsed(latest);
    const saved = captured === null ? undefined : parsed(captured);
    const merged = key === OFFICIAL_LIBRARY_KEYS[2]
      ? { ...(saved ?? pub), gearSets: mergeEntries(records(pub.gearSets), records(live.gearSets),
        records(base.gearSets), records(next.gearSets), ['equipments'], saved && records(saved.gearSets)) }
      : mergeEntries(pub, live, base, next, key === OFFICIAL_LIBRARY_KEYS[3] ? ['items', 'effects'] : [], saved);
    const result = JSON.stringify(merged);
    combined.set(cacheKey, { inputs, result });
    return result;
  } catch { return captured ?? official; }
}

export async function captureLegacyLibraries() {
  for (const key of OFFICIAL_LIBRARY_KEYS) {
    const value = persistentLocalStorage.getItem(key);
    const target = `${LEGACY_VIEW}/${key}`;
    if (value === null) persistentLocalStorage.removeItem(target);
    else persistentLocalStorage.setItem(target, value);
  }
  persistentLocalStorage.setItem(LEGACY_VIEW, '1');
  await persistentLocalStorage.flush();
}

export function hasLegacyLibraries() {
  return persistentLocalStorage.getItem(LEGACY_VIEW) !== null;
}

export async function activateOfficialCatalog(version: string) {
  if (!hasLegacyLibraries()) {
    // A fresh install also needs initial editable libraries for the data editors.
    if (OFFICIAL_LIBRARY_KEYS.every(key => persistentLocalStorage.getItem(key) === null)) {
      for (const key of OFFICIAL_LIBRARY_KEYS) {
        const value = persistentLocalStorage.getItem(catalogKey(key, version));
        if (value !== null) persistentLocalStorage.setItem(key, value);
      }
    }
    await captureLegacyLibraries();
  }
  await rememberOriginalCatalog(version);
  await persistentLocalStorage.flush();
  setLatestCatalogVersion(version);
}

export async function storeOfficialCatalog(version: string, local: Record<string, unknown>, repairVerifiedRelease = false) {
  const entries = OFFICIAL_LIBRARY_KEYS.map(key => {
    const value = typeof local[key] === 'string' ? JSON.parse(local[key]) : local[key];
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) throw new Error('官方资料缺少有效的资料库。');
    const name = catalogKey(key, version);
    const serialized = JSON.stringify(value);
    const previous = persistentLocalStorage.getItem(name);
    if (previous !== null && previous !== serialized && !repairVerifiedRelease) throw new Error('同一版本的官方资料内容不一致。');
    return [name, serialized] as const;
  });
  for (const [name, serialized] of entries) {
    if (persistentLocalStorage.getItem(name) !== serialized) persistentLocalStorage.setItem(name, serialized);
  }
  if (!hasReleaseView(version)) persistentLocalStorage.setItem(`catalog-view/${version}`, '1');
  await persistentLocalStorage.flush();
}
