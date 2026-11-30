import assert from 'node:assert/strict';
import type { TimelineSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { persistentLocalStorage } from '../storage/persistentStorage';
import { hasCatalog, readCatalogItem, storePortableTimelineCatalog } from '../data/officialCatalog';
import { selectTimelineFileLibraries } from './portableTimelineFile';

const [operators, weapons, equipment, buffs] = OFFICIAL_LIBRARY_KEYS;
const payload = {
  selectedCharacters: ['on-axis'],
  operatorConfigPageCache: {
    'on-axis': { weapon: { name: '旧武器' }, equipment: { pieces: [{ equipmentId: 'glove' }], setBuffs: [] } },
  },
  characterInputMap: {},
  allBuffList: [{ name: '独立命中' }],
} as unknown as TimelineSnapshotPayload;
const libraries = {
  [operators]: { 'on-axis': { name: '旧干员' }, 'other': { name: '其他私有干员' } },
  [weapons]: { local: { name: '旧武器' }, unrelated: { name: '别的武器' } },
  [equipment]: { gearSets: { set: { equipments: { glove: { id: 'glove' }, armor: { id: 'armor' } }, threePieceBuffs: ['set-buff'] } } },
  [buffs]: { group: { items: { item: { effects: { hit: { name: '独立命中' }, other: { name: '未带 Buff' } } } } } },
};
const portable = selectTimelineFileLibraries([payload], libraries);
assert.deepEqual(portable, {
  [operators]: { 'on-axis': { name: '旧干员' } },
  [weapons]: { local: { name: '旧武器' } },
  [equipment]: { gearSets: { set: { equipments: { glove: { id: 'glove' } }, threePieceBuffs: ['set-buff'] } } },
  [buffs]: { group: { items: { item: { effects: { hit: { name: '独立命中' } } } } } },
});

const originalFlush = persistentLocalStorage.flush;
try {
  persistentLocalStorage.flush = async () => {};
  const version = await storePortableTimelineCatalog(portable);
  assert.equal(version, await storePortableTimelineCatalog(portable));
  assert.ok(hasCatalog(version));
  assert.deepEqual(JSON.parse(readCatalogItem(operators, version)!), portable[operators]);
  assert.equal(persistentLocalStorage.getItem(operators), null);
  persistentLocalStorage.removeItem(`timeline-file/catalog/${version}`);
} finally {
  persistentLocalStorage.flush = originalFlush;
}
