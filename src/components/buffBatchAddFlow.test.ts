import assert from 'node:assert/strict';
import {
  getTimelineSessionSnapshot,
  setTimelineSessionWorkingPayload,
  shouldHydrateTimelineCheckoutOnCanvasMount,
} from '../agentKernel/timelineRepository/timelineSession';
import { STORAGE_KEYS } from '../constants/storage-keys';
import { getSkillButtonTable, setSkillButtonTable } from '../core/repositories';
import { saveTimelineData } from '../core/repositories/timelineRepository';
import { addBuffToButton, getBuffsByButtonId, loadBuffsToCache } from '../core/services/buffService';
import type { Character, TimelineData } from '../types';
import type { SkillButtonBuff } from '../types/storage';
import { safeSessionStorage } from '../utils/storage';
import { applyTimelineSnapshotPayload, createTimelineSnapshotEntry } from '../utils/timelineSnapshotStorage';
import { buffFromSearchResult, seedAddTargetsForBuff } from './buffBatchEditModel';
import { confirmPendingBuffAdds } from './useBuffBatchEditWorkbench';

const character = { id: 'operator-a', name: '干员甲', element: 'electric' } as Character;
const buttons = ['a', 'b', 'c'].map((id, nodeIndex) => ({
  id,
  characterId: character.id,
  characterName: character.name,
  skillType: 'A' as const,
  staffIndex: 0,
  lineIndex: 0,
  nodeIndex,
  nodeNumber: nodeIndex + 1,
  position: { x: nodeIndex * 100, y: 0 },
  selectedBuff: [],
}));
const timeline: TimelineData = {
  version: '1.1.0',
  createdAt: 1,
  updatedAt: 1,
  staffLines: [{
    staffIndex: 0,
    characterName: character.name,
    occupiedNodes: buttons.map((button) => button.nodeIndex),
    buttons: buttons.map((button) => ({ ...button, buffIds: [] })),
  }],
};
const candidate = buffFromSearchResult({
  key: 'operator-a/crit',
  sourceKind: 'candidate',
  groupId: 'operator-a',
  groupName: '干员甲',
  itemId: 'skill',
  itemName: '技能',
  effectId: 'crit',
  displayName: '测试双暴',
  name: 'test-crit',
  type: 'critRateBoost',
  sourceName: character.name,
  source: 'operator',
  value: 0.25,
  category: 'condition',
});
const buffById = new Map([[candidate.id, candidate]]);
const oldStorage = { ...safeSessionStorage };
const oldSession = getTimelineSessionSnapshot();
const storage = new Map<string, string>();

try {
  safeSessionStorage.getItem = (key) => storage.get(key) ?? null;
  safeSessionStorage.setItem = (key, value) => { storage.set(key, value); };
  safeSessionStorage.removeItem = (key) => { storage.delete(key); };
  safeSessionStorage.setItem(STORAGE_KEYS.SELECTED_CHARACTERS, JSON.stringify([character]));
  saveTimelineData(timeline);
  setSkillButtonTable(Object.fromEntries(buttons.map((button) => [button.id, button])));
  loadBuffsToCache();

  const baseline = createTimelineSnapshotEntry('添加前');
  assert.ok(baseline);
  setTimelineSessionWorkingPayload(baseline.payload, 'checkout');
  assert.deepEqual(confirmPendingBuffAdds({}, buttons, buffById), { status: 'empty' });
  assert.deepEqual(confirmPendingBuffAdds({ [candidate.id]: [] }, buttons, buffById), { status: 'empty' });
  assert.equal(getTimelineSessionSnapshot().workingPayloadSource, 'checkout');

  const pendingAdds = seedAddTargetsForBuff({}, candidate.id, [buttons[0], buttons[2]]);
  assert.deepEqual(pendingAdds, { [candidate.id]: ['a', 'c'] });
  assert.deepEqual(buttons.map(({ id }) => getBuffsByButtonId(id).length), [0, 0, 0]);
  const adjustedAdds = { [candidate.id]: ['c'] };
  const clearedAdds = { [candidate.id]: [] };
  assert.equal(seedAddTargetsForBuff(adjustedAdds, candidate.id, buttons), adjustedAdds);
  assert.equal(seedAddTargetsForBuff(clearedAdds, candidate.id, buttons), clearedAdds);

  assert.deepEqual(confirmPendingBuffAdds(pendingAdds, buttons, buffById), { status: 'saved' });
  const applied = buttons.map(({ id }) => getBuffsByButtonId(id).map((buff) => buff.displayName));
  assert.deepEqual(applied, [['测试双暴'], [], ['测试双暴']]);
  const committed = getTimelineSessionSnapshot();
  assert.equal(committed.workingPayloadSource, 'runtime');
  assert.equal(shouldHydrateTimelineCheckoutOnCanvasMount(false, committed.workingPayloadSource), false);

  const saved = createTimelineSnapshotEntry('批量添加后');
  assert.ok(saved);
  const appliedId = saved.payload.skillButtonTable.a.selectedBuff?.[0];
  assert.ok(appliedId);
  assert.deepEqual(saved.payload.timelineData.staffLines[0].buttons.map((button) => button.buffIds), [
    [appliedId], [], [appliedId],
  ]);
  assert.equal(saved.payload.allBuffList.find((buff) => buff.id === appliedId)?.refCount, 2);
  applyTimelineSnapshotPayload(baseline.payload);
  loadBuffsToCache();
  assert.deepEqual(buttons.map(({ id }) => getBuffsByButtonId(id).length), [0, 0, 0]);
  applyTimelineSnapshotPayload(JSON.parse(JSON.stringify(saved.payload)));
  loadBuffsToCache();
  assert.deepEqual(buttons.map(({ id }) => getBuffsByButtonId(id).map((buff) => buff.displayName)), applied);
  assert.deepEqual(confirmPendingBuffAdds(pendingAdds, buttons, buffById), { status: 'unchanged' });

  const secondBuff: SkillButtonBuff = { ...candidate, id: 'second-candidate', name: 'second', displayName: '第二个 Buff' };
  assert.deepEqual(seedAddTargetsForBuff({}, secondBuff.id, []), {});
  assert.deepEqual(confirmPendingBuffAdds({ [secondBuff.id]: ['b'] }, buttons, new Map([[secondBuff.id, secondBuff]])), {
    status: 'saved',
  });
  assert.deepEqual(getBuffsByButtonId('b').map((buff) => buff.displayName), ['第二个 Buff']);
  assert.deepEqual(seedAddTargetsForBuff({}, appliedId, Object.values(getSkillButtonTable())), {
    [appliedId]: ['b'],
  });

  const { id: _id, ...directBuff } = { ...secondBuff, name: 'direct', displayName: '逐卡添加' };
  assert.equal(addBuffToButton('b', directBuff).success, true);
  assert.deepEqual(getBuffsByButtonId('b').map((buff) => buff.displayName), ['第二个 Buff', '逐卡添加']);

  assert.deepEqual(confirmPendingBuffAdds({ [secondBuff.id]: ['a', 'missing'] }, buttons, new Map([[secondBuff.id, secondBuff]])), {
    status: 'failed',
    changed: true,
    failedAdds: { [secondBuff.id]: ['missing'] },
  });
  assert.deepEqual(getBuffsByButtonId('a').map((buff) => buff.displayName), ['测试双暴', '第二个 Buff']);
} finally {
  Object.assign(safeSessionStorage, oldStorage);
  loadBuffsToCache();
  setTimelineSessionWorkingPayload(oldSession.workingPayload, oldSession.workingPayloadSource);
}

console.log('Buff batch preselection, confirmation and snapshot restore: PASS');
