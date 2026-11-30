import { getBuffsByButtonId } from '../../core/services/buffService';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { OperatorDraft } from '../../core/templates/operatorTemplate';
import type { TimelineSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { applyTimelineSnapshotPayload, normalizeSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { persistentLocalStorage, persistentWorkspaceStorage } from '../storage/persistentStorage';
import { safeSessionStorage, setRuntimeOperatorTemplateMap } from '../../utils/storage';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import { buildDamageReportSnapshot } from '../../core/services/damageReportService';
import { AVAILABLE_CATALOG, captureLegacyLibraries, readCatalogItem, rememberOriginalCatalog, setLatestCatalogVersion, storeOfficialCatalog } from './officialCatalog';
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
  // An old button can retain older hit metadata than the local template it used yesterday.
  persistentLocalStorage.setItem(key, JSON.stringify(next[key]));
  setLatestCatalogVersion('');
  const oldButtonReport = report(payload);
  assert.equal(oldButtonReport.expected, 450);
  await captureLegacyLibraries();
  setLatestCatalogVersion('new');
  assert.equal(report(payload).expected, oldButtonReport.expected);
  assert.deepEqual(timelineCatalogWarnings(payload), []);
  persistentLocalStorage.setItem(key, JSON.stringify(old[key]));
  assert.equal(report(payload).expected, oldButtonReport.expected, 'reopening uses the effective pre-update library');

  const privateId = 'privateDraft';
  const setPrivate = (draft: OperatorDraft) => persistentLocalStorage.setItem(key, JSON.stringify({
    ...old[key], [privateId]: { ...draft, id: privateId },
  }));
  setPrivate(oldDraft);
  const pinned = 'new';
  const privateButton = { ...payload.skillButtonTable[button.id], characterId: privateId };
  const privateAxis = { ...payload, officialDataVersion: pinned, selectedCharacters: [privateId],
    characterInputMap: { [privateId]: payload.characterInputMap[id] }, skillButtonTable: { b: privateButton } };
  setPrivate(next[key][id]);
  const readPrivateRate = (version: Parameters<typeof readCatalogItem>[1]) => {
    const draft = JSON.parse(readCatalogItem(key, version)!)[privateId];
    return buildRuntimeOperatorTemplateFromDraft(draft).skills.find(s => s.id === skill.id)!.hits[1].levels!.L1;
  };
  for (const version of [pinned, 'new~previous-private-hash', '', AVAILABLE_CATALOG] as const) {
    assert.equal(readPrivateRate(version), 0.45, 'private edits are visible on every timeline');
  }
  assert.deepEqual(timelineCatalogWarnings(privateAxis), []);
  persistentLocalStorage.setItem(key, JSON.stringify(old[key]));
  assert.equal(JSON.parse(readCatalogItem(key, pinned)!).privateDraft, undefined);

  const buffKey = OFFICIAL_LIBRARY_KEYS[3];
  const makeBuffs = (official: number, custom: number) => ({
    group: { name: 'Group', items: { item: { name: 'Item', effects: {
      public: { name: 'public', value: official, type: 'allDmgBonus' },
      private: { name: 'private', value: custom, type: 'allDmgBonus' },
    } } } },
  });
  const publisher = (value: number) => {
    const library = makeBuffs(value, 0);
    return { group: { ...library.group, items: { item: { name: 'Item', effects: { public: library.group.items.item.effects.public } } } } };
  };
  await storeOfficialCatalog('buff-old', { ...old, [buffKey]: publisher(0.1) });
  persistentLocalStorage.setItem(buffKey, JSON.stringify(makeBuffs(0.1, 0.2)));
  const customBuff = { id: 'attached', name: 'private', displayName: 'Private', sourceName: 'Group', source: 'local_custom',
    type: 'allDmgBonus', value: 0.2, refCount: 1, libraryRef: JSON.stringify(['group','item','private']) };
  const mounted = { ...payload, officialDataVersion: 'buff-old', allBuffList: [customBuff],
    skillButtonTable: { [button.id]: { ...payload.skillButtonTable[button.id], selectedBuff: [customBuff.id] } } };
  const beforeEdit = report(mounted).expected;
  await storeOfficialCatalog('buff-new', { ...next, [buffKey]: publisher(0.4) });
  setLatestCatalogVersion('buff-new');
  assert.equal(report(mounted).expected, beforeEdit);
  persistentLocalStorage.setItem(buffKey, JSON.stringify(makeBuffs(0.99, 0.55)));
  assert.equal(getBuffsByButtonId(button.id)[0].value, 0.55);
  assert.ok(buildDamageReportSnapshot().buttons[0].expected > beforeEdit);
  assert.equal(JSON.parse(readCatalogItem(buffKey)!).group.items.item.effects.public.value, 0.1);
  assert.equal(JSON.parse(readCatalogItem(buffKey, AVAILABLE_CATALOG)!).group.items.item.effects.public.value, 0.4);

  const { libraryRef, ...copiedBuff } = customBuff;
  const oldView = 'buff-old~previous-private-hash';
  persistentLocalStorage.setItem(`catalog-view/${oldView}/${buffKey}`, JSON.stringify(makeBuffs(0.1, 0.2)));
  const renamed = makeBuffs(0.99, 0.65);
  renamed.group.items.item.effects.private.name = 'renamed';
  persistentLocalStorage.setItem(buffKey, JSON.stringify(renamed));
  const copiedAxis = { ...mounted, officialDataVersion: oldView, allBuffList: [copiedBuff] };
  assert.ok(report(copiedAxis).expected > beforeEdit);
  assert.equal(getBuffsByButtonId(button.id)[0].value, 0.65);
  assert.equal(getBuffsByButtonId(button.id)[0].libraryRef, libraryRef);
  const officialMount = { ...copiedBuff, id: 'candidate-add-group/item/public', name: 'former-public-name' };
  const oldOfficialAxis = { ...copiedAxis, allBuffList: [officialMount], skillButtonTable: {
    [button.id]: { ...mounted.skillButtonTable[button.id], selectedBuff: [officialMount.id] },
  } };
  report(oldOfficialAxis);
  assert.equal(getBuffsByButtonId(button.id)[0].value, 0.1);

  assert.ok(timelineCatalogWarnings({ ...oldOfficialAxis, allBuffList: getBuffsByButtonId(button.id) })
    .some(message => message.includes('与新版不同') && message.includes('Buff')));

  const legacyButton = { ...payload.skillButtonTable[button.id], runtimeSkillId: 'skill-1' };
  const cosmetic = { ...next, [key]: { ...next[key], [id]: { ...next[key][id], avatarUrl: 'other.png' } } };
  await storeOfficialCatalog('identical-skills', cosmetic);
  setLatestCatalogVersion('identical-skills');
  assert.deepEqual(timelineCatalogWarnings({ ...newPayload, skillButtonTable: { b: legacyButton } }), []);

  const published = release('20261128.223731.acea22ef8bb2');
  const changed = structuredClone(published);
  const sui = 'chr_0036_jsspsi';
  changed[key][sui].skills['skill-E-2'].hitMeta.hit1.levels.L1 = 0.88;
  await storeOfficialCatalog('before-layer', published);
  await storeOfficialCatalog('after-layer', changed);
  setLatestCatalogVersion('after-layer');
  const parent = { ...legacyButton, characterId: sui, characterName: '祀', runtimeSkillId: 'skill-E-1', skillType: 'E' };
  const suiAxis = { ...payload, officialDataVersion: 'before-layer', selectedCharacters: [sui],
    characterInputMap: { [sui]: { ...payload.characterInputMap[id], potential: '满潜' } }, skillButtonTable: { b: parent } };
  assert.ok(timelineCatalogWarnings(suiAxis).some(message => message.includes('本轴 4.3355，新版 4.8415')));
  assert.deepEqual(timelineCatalogWarnings({ ...suiAxis,
    characterInputMap: { [sui]: { ...suiAxis.characterInputMap[sui], potential: '0潜' } } }), []);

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
