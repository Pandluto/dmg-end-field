import { readCatalogItem, storePortableTimelineCatalog } from '../data/officialCatalog';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import {
  canonicalizeWebImageReferences,
  exportWebImageAssets,
  importWebImageAssets,
  type PortableWebImageAsset,
} from '../resources/webImageLibrary';
import {
  buildTimelineBundleV2,
  parseTimelineBundleV2,
  parseTimelineShareFile,
  sanitizePortableValue,
  type TimelineBundleV2,
  type TimelineSnapshotPayload,
} from '../../utils/timelineSnapshotStorage';

const FILE_TYPE = 'dmg.timeline-file.v1';
const MAX_FILE_SIZE = 64 * 1024 * 1024;
type Rows = Record<string, unknown>;
type CatalogEntry = { sourceVersion: string; libraries: Rows };
type PortableTimelineFile = {
  type: typeof FILE_TYPE;
  bundle: TimelineBundleV2;
  catalogs: CatalogEntry[];
  imageAssets: PortableWebImageAsset[];
};

function isRecord(value: unknown): value is Rows {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function records(value: unknown): Rows {
  return isRecord(value) ? value : {};
}

export function selectTimelineFileLibraries(payloads: TimelineSnapshotPayload[], libraries: Rows): Rows {
  const [operators, weapons, equipment, buffs] = OFFICIAL_LIBRARY_KEYS;
  const selected = new Set(payloads.flatMap(payload => payload.selectedCharacters));
  const configs = payloads.flatMap(payload => Object.values(payload.operatorConfigPageCache));
  const weaponNames = new Set(configs.flatMap(config => [config.weapon?.id, config.weapon?.name].filter(Boolean)));
  const equipmentIds = new Set(configs.flatMap(config => config.equipment?.pieces?.map(piece => piece.equipmentId) ?? []));
  const equippedSets = new Set(configs.flatMap(config => config.equipment?.setBuffs?.map(buff => buff.gearSetId) ?? []));
  const buffNames = new Set(payloads.flatMap(payload => payload.allBuffList.flatMap(buff => [buff.name, buff.displayName])));
  for (const payload of payloads) {
    for (const input of Object.values(payload.characterInputMap)) {
      if (input.weapon?.name) weaponNames.add(input.weapon.name);
    }
  }

  return {
    [operators]: Object.fromEntries(Object.entries(records(libraries[operators])).filter(([id]) => selected.has(id))),
    [weapons]: Object.fromEntries(Object.entries(records(libraries[weapons])).filter(([id, entry]) => (
      weaponNames.has(id) || weaponNames.has(String(records(entry).name ?? ''))
    ))),
    [equipment]: {
      gearSets: Object.fromEntries(Object.entries(records(records(libraries[equipment]).gearSets)).flatMap(([id, value]) => {
        const set = records(value);
        const equipments = Object.fromEntries(Object.entries(records(set.equipments)).filter(([key, item]) => (
          equipmentIds.has(key) || equipmentIds.has(String(records(item).id ?? ''))
        )));
        return Object.keys(equipments).length || equippedSets.has(id) ? [[id, { ...set, equipments }]] : [];
      })),
    },
    [buffs]: Object.fromEntries(Object.entries(records(libraries[buffs])).flatMap(([id, value]) => {
      const group = records(value);
      const items = Object.fromEntries(Object.entries(records(group.items)).flatMap(([key, value]) => {
        const item = records(value);
        const effects = Object.fromEntries(Object.entries(records(item.effects)).filter(([key, effect]) => (
          [key, records(effect).name, records(effect).displayName].some(name => typeof name === 'string' && buffNames.has(name))
        )));
        return Object.keys(effects).length ? [[key, { ...item, effects }]] : [];
      }));
      return Object.keys(items).length ? [[id, { ...group, items }]] : [];
    })),
  };
}

function collectImagePaths(value: unknown, paths: Set<string>) {
  if (typeof value === 'string' && value.startsWith('assets/images/')) paths.add(value);
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) collectImagePaths(entry, paths);
  }
}

export async function makePortableTimelineFile(bundle: TimelineBundleV2): Promise<PortableTimelineFile> {
  const byVersion = new Map<string, TimelineSnapshotPayload[]>();
  for (const payload of bundle.payloads) {
    const version = payload.officialDataVersion ?? '';
    const entries = byVersion.get(version) ?? [];
    entries.push(payload);
    byVersion.set(version, entries);
  }
  const catalogs = [...byVersion].map(([sourceVersion, payloads]) => {
    const available = Object.fromEntries(OFFICIAL_LIBRARY_KEYS.map(key => [key, JSON.parse(readCatalogItem(key, sourceVersion) ?? '{}')]));
    const libraries = selectTimelineFileLibraries(payloads, available);
    return { sourceVersion, libraries: records(sanitizePortableValue(canonicalizeWebImageReferences(libraries))) };
  });
  const imagePaths = new Set<string>();
  collectImagePaths(canonicalizeWebImageReferences(bundle.payloads), imagePaths);
  collectImagePaths(catalogs, imagePaths);
  return { type: FILE_TYPE, bundle, catalogs, imageAssets: await exportWebImageAssets(imagePaths) };
}

function rewriteImagePaths<T>(value: T, assets: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (assets.get(value.replace(/^\/?(?:\.\/)?/, '')) ?? value) as T;
  if (Array.isArray(value)) return value.map(entry => rewriteImagePaths(entry, assets)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewriteImagePaths(entry, assets)])) as T;
  }
  return value;
}

async function readPortableFile(raw: Rows): Promise<TimelineBundleV2> {
  const bundle = await parseTimelineBundleV2(JSON.stringify(raw.bundle));
  if (!bundle || !Array.isArray(raw.catalogs) || !Array.isArray(raw.imageAssets)) throw new Error('排轴文件内容无效。');
  const required = new Set(bundle.payloads.map(payload => payload.officialDataVersion ?? ''));
  const catalogs = new Map<string, Rows>();
  for (const entry of raw.catalogs) {
    const { sourceVersion, libraries } = records(entry);
    if (typeof sourceVersion !== 'string' || !required.has(sourceVersion) || catalogs.has(sourceVersion)
      || !isRecord(libraries) || OFFICIAL_LIBRARY_KEYS.some(key => !isRecord(libraries[key]))) {
      throw new Error('排轴文件附带的干员和配装资料无效。');
    }
    catalogs.set(sourceVersion, records(libraries));
  }
  if (catalogs.size !== required.size) throw new Error('排轴文件缺少用于计算的资料。');

  const imagePaths = new Map<string, string>();
  const images = new Map<string, PortableWebImageAsset>();
  for (const entry of raw.imageAssets) {
    const image = records(entry) as Partial<PortableWebImageAsset>;
    const extension = typeof image.relativePath === 'string' && image.relativePath.match(/\.(png|jpe?g|webp|gif|svg)$/i)?.[1]?.toLowerCase();
    if (typeof image.relativePath !== 'string' || !image.relativePath.startsWith('assets/images/') || !extension
      || typeof image.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(image.sha256)
      || typeof image.contentBase64 !== 'string' || !Number.isSafeInteger(image.sizeBytes)) {
      throw new Error('排轴文件附带的图片无效。');
    }
    const path = `assets/images/timeline-imports/${image.sha256}.${extension}`;
    imagePaths.set(image.relativePath, path);
    images.set(path, { ...image, relativePath: path, mimeType: extension === 'svg' ? 'image/svg+xml' : extension === 'jpg' ? 'image/jpeg' : `image/${extension}` } as PortableWebImageAsset);
  }
  await importWebImageAssets([...images.values()]);
  const versions = new Map<string, string>();
  for (const [sourceVersion, libraries] of catalogs) {
    versions.set(sourceVersion, await storePortableTimelineCatalog(rewriteImagePaths(libraries, imagePaths)));
  }
  return {
    ...bundle,
    payloads: bundle.payloads.map(payload => ({
      ...rewriteImagePaths(payload, imagePaths), officialDataVersion: versions.get(payload.officialDataVersion ?? ''),
    })),
  };
}

export async function parsePortableTimelineFile(file: File): Promise<TimelineBundleV2> {
  if (file.size > MAX_FILE_SIZE) throw new Error('排轴文件超过 64 MB。');
  const text = (await file.text()).replace(/^\uFEFF/, '');
  const decoded = records(JSON.parse(text));
  if (decoded.type === FILE_TYPE) return readPortableFile(decoded);
  const bundle = await parseTimelineBundleV2(text);
  if (bundle) return bundle;
  const legacy = parseTimelineShareFile(text);
  if (!legacy) throw new Error('文件不是可读取的排轴存档。');
  const id = crypto.randomUUID();
  return buildTimelineBundleV2({
    timelineId: id,
    label: legacy.label,
    snapshot: { id, label: legacy.label, createdAt: legacy.exportedAt, payload: legacy.payload,
      summary: { characterCount: 0, buttonCount: 0, buffCount: 0 } },
  });
}
