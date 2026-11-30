import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { OperatorDraft } from '../../core/templates/operatorTemplate';
import type { TimelineSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { applyTimelineSnapshotPayload, normalizeSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { persistentLocalStorage, persistentWorkspaceStorage } from '../storage/persistentStorage';
import { safeSessionStorage, setRuntimeOperatorTemplateMap } from '../../utils/storage';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import { buildDamageReportSnapshot } from '../../core/services/damageReportService';
import { readCatalogItem, rememberOriginalCatalog, setLatestCatalogVersion, storeOfficialCatalog } from './officialCatalog';
import { timelineCatalogWarnings } from './timelineCatalogWarnings';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';

function release(directory: string) {
  return JSON.parse(readFileSync(`public/resources/releases/${directory}/data/default-local-data.json`, 'utf8')).storage.local;
}
const old = release('20261128.171306.3cf0f72b9cf7');
const next = release('20261128.201655.2367e77c7c6c');
const [key] = OFFICIAL_LIBRARY_KEYS;
const oldDraft = (old[key] as Record<string, OperatorDraft>)['chr_0007_ikut'];
assert.equal(oldDraft.name, '弧光');
const id = oldDraft.id;
const session = new Map<string, string>();
const originalStorage = { ...safeSessionStorage };
const originalFlush = persistentLocalStorage.flush;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const localValues = persistentLocalStorage.entries();
const workspaceValues = persistentWorkspaceStorage.entries();
try {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { href: 'http://localhost/' } } });
  const original = buildRuntimeOperatorTemplateFromDraft(structuredClone(oldDraft));
  const skill = original.skills.find(item => item.id === 'skill-B-1')!;
  const levels = { A: 'L1', B: 'L1', E: 'L1', Q: 'L1', Dot: 'M3' } as const;
  const button = { id: 'battle-skill', characterId: id, characterName: original.name, skillType: 'B',
    staffIndex: 0, nodeIndex: 1, nodeNumber: 2, position: { x: 20, y: 20 }, runtimeSkillId: skill.id,
    skillDisplayName: skill.displayName, customHits: skill.hits, selectedBuff: [],
    runtimeSnapshot: { atk: 1000, critRate: 0, critDmg: 0.5 } } as const;
  const payload = normalizeSnapshotPayload({
    selectedCharacters: [id], timelineData: { version: '1', createdAt: 1, updatedAt: 1,
      staffLines: [{ staffIndex: 0, characterName: original.name, buttons: [button], occupiedNodes: [1] }] },
    skillButtonTable: { [button.id]: button }, allBuffList: [], anomalyStateSnapshots: [],
    characterInputMap: { [id]: { potential: '0潜', skillLevels: levels, equipment: {}, weapon: { name: '', potentialMode: '满潜' } } },
  } as unknown as TimelineSnapshotPayload);
  safeSessionStorage.getItem = key => session.get(key) ?? null;
  safeSessionStorage.setItem = (key, value) => { session.set(key, value); };
  safeSessionStorage.removeItem = key => { session.delete(key); };
  persistentLocalStorage.flush = async () => {};
  for (const key of OFFICIAL_LIBRARY_KEYS) persistentLocalStorage.setItem(key, JSON.stringify(old[key]));
  await storeOfficialCatalog('original', old);
  await rememberOriginalCatalog('original');
  persistentLocalStorage.setItem(key, JSON.stringify({ ...old[key], privateDraft: { ...oldDraft, id: 'privateDraft' } }));
  const originalBytes = persistentLocalStorage.getItem(key);
  function report(timeline: TimelineSnapshotPayload) {
    applyTimelineSnapshotPayload(timeline);
    const draft = JSON.parse(readCatalogItem(key)!)[id];
    setRuntimeOperatorTemplateMap({ [id]: buildRuntimeOperatorTemplateFromDraft(draft) });
    return buildDamageReportSnapshot().buttons[0];
  }
  const before = report(payload);
  assert.ok(before.expected > 0);
  await storeOfficialCatalog('new', next);
  setLatestCatalogVersion('new');
  const after = report(payload);
  assert.deepEqual(after.hits, before.hits);
  assert.equal(after.expected, before.expected);
  assert.equal(persistentLocalStorage.getItem(key), originalBytes);
  assert.ok(timelineCatalogWarnings(payload).some(message => message.includes('本轴 1.8，新版 0.45')));
  const newPayload = { ...payload, officialDataVersion: 'new' };
  assert.ok(JSON.parse(readCatalogItem(key, 'new')!).privateDraft);
  const updated = report(newPayload);
  assert.ok(updated.expected > 0 && updated.expected < before.expected);
  assert.deepEqual(timelineCatalogWarnings(newPayload), []);
  await storeOfficialCatalog('cosmetic', { ...old, [key]: { ...old[key], [id]: { ...oldDraft, avatarUrl: 'new.png' } } });
  setLatestCatalogVersion('cosmetic');
  assert.deepEqual(timelineCatalogWarnings(payload), []);
  assert.deepEqual(report(newPayload).hits, updated.hits);
} finally {
  setLatestCatalogVersion('');
  Object.assign(safeSessionStorage, originalStorage);
  persistentLocalStorage.flush = originalFlush;
  for (const [storage, values] of [[persistentLocalStorage, localValues], [persistentWorkspaceStorage, workspaceValues]] as const) {
    storage.clear();
    for (const [key, value] of values) storage.setItem(key, value);
  }
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}
