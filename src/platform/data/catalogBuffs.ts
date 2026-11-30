import type { BuffDraft } from '../../components/buffDraftModel';
import type { SkillButtonBuff } from '../../types/storage';
import { normalizeStoredBuffDefinition } from '../../core/services/buffStorageNormalization';
import { previousTimelineBuffLibrary, readCatalogItem } from './officialCatalog';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';

function flatten(groups: Record<string, BuffDraft>) {
  return Object.entries(groups).flatMap(([groupId, group]) =>
    Object.entries(group.items || {}).flatMap(([itemId, item]) =>
      Object.entries(item.effects || {}).map(([effectId, rawEffect]) => {
        const effect = normalizeStoredBuffDefinition(rawEffect);
        const definition = {
          name: effect.name || effectId, displayName: effect.displayName || effectId,
          sourceName: effect.sourceName || item.sourceName || group.sourceName || group.name || groupId,
          source: effect.source || 'local_custom', level: effect.level || '',
          type: effect.type, value: effect.value, condition: effect.condition, description: effect.description,
          category: effect.category, maxStacks: effect.maxStacks, multiplier: effect.multiplier,
          effectKind: effect.effectKind, extraHitConfig: effect.extraHitConfig,
        };
        return { ...definition, definition, key: `${groupId}/${itemId}/${effectId}`,
          libraryRef: JSON.stringify([groupId, itemId, effectId]), sourceKind: 'local' as const,
          groupId, groupName: group.name || groupId, itemId, itemName: item.name || itemId, effectId };
      })));
}

type Entry = ReturnType<typeof flatten>[number];
let lastRaw: string | null | undefined;
let entries: Entry[] = [];
let byRef = new Map<string, Entry>();
type NamedBuff = Pick<SkillButtonBuff, 'source' | 'sourceName' | 'name' | 'level'>;
const nameKey = (buff: NamedBuff) => JSON.stringify([buff.source, buff.sourceName, buff.name, buff.level || '']);

function parseEntries(raw: string | null): Entry[] {
  try { return flatten(JSON.parse(raw || '{}')); } catch { return []; }
}

function uniqueRefs(rows: Entry[], keyOf: (entry: Entry) => string) {
  const refs = new Map<string, string | null>();
  for (const entry of rows) {
    const key = keyOf(entry);
    refs.set(key, refs.has(key) ? null : entry.libraryRef);
  }
  return refs;
}

let byName = new Map<string, string | null>();
let byBulkId = new Map<string, string | null>();
let previousRaw: string | null | undefined;
let previousNames = new Map<string, string | null>();

export function readLocalBuffSearchEntries() {
  const raw = readCatalogItem(OFFICIAL_LIBRARY_KEYS[3]);
  if (raw !== lastRaw) {
    entries = parseEntries(raw);
    lastRaw = raw;
    byRef = new Map(entries.map(entry => [entry.libraryRef, entry]));
    byName = uniqueRefs(entries, nameKey);
    byBulkId = uniqueRefs(entries, entry => `candidate-add-${entry.key}`);
  }
  return entries;
}

// Older bulk mounts used the library path as the ID. Individual mounts copied
// the definition, so recover a reference only when its old name is unambiguous.
function legacyRef(buff: SkillButtonBuff) {
  if (byBulkId.has(buff.id)) return byBulkId.get(buff.id);
  const raw = previousTimelineBuffLibrary();
  if (raw !== previousRaw) {
    previousRaw = raw;
    previousNames = uniqueRefs(parseEntries(raw), nameKey);
  }
  const key = nameKey(buff);
  return previousNames.has(key) ? previousNames.get(key) : byName.get(key);
}

export function resolveLibraryBuff(buff: SkillButtonBuff): SkillButtonBuff {
  if (!buff.libraryRef && (buff.ownerBuffDomain || buff.manualOperatorCard || buff.source === 'anomaly_state')) return buff;
  readLocalBuffSearchEntries();
  const ref = buff.libraryRef || legacyRef(buff);
  const entry = ref && byRef.get(ref);
  return entry ? { ...buff, ...entry.definition, libraryRef: entry.libraryRef } : buff;
}
