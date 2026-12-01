import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildConfigSnapshot } from '../../core/calculators/operatorPanelCalculator';
import { removeBuffFromButton, setBuffStackOnButton } from '../../core/services/buffService';
import { buildDamageReportSnapshot } from '../../core/services/damageReportService';
import { adaptRuntimeTemplateToLegacyCharacter } from '../../core/services/localOperatorAdapter';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import { addSkillButton, createEmptyTimelineData } from '../../core/services/timelineService';
import { createDefaultMobileOperatorConfig } from '../../mobile/mobileDraft';
import { initializeMobileSkillBuffs, resolveMobileSkillTemplate } from '../../mobile/mobileRuntime';
import type { MobileTimelineAction } from '../../mobile/model';
import { getSkillButtonById, safeSessionStorage, setRuntimeOperatorTemplateMap } from '../../utils/storage';
import { applyTimelineSnapshotPayload, getCurrentTimelineSnapshotPayload, normalizeSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { persistentWorkspaceStorage } from '../storage/persistentStorage';

const session = new Map<string, string>();
const oldMethods = { ...safeSessionStorage };
const oldWorkspace = persistentWorkspaceStorage.entries();
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
try {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { href: 'http://localhost/' } } });
  safeSessionStorage.getItem = key => session.get(key) ?? null;
  safeSessionStorage.setItem = (key, value) => { session.set(key, value); };
  safeSessionStorage.removeItem = key => { session.delete(key); };
  const actor = 'tifeng';
  const catalog = JSON.parse(readFileSync('public/data/default-local-data.json', 'utf8')).storage.local;
  const template = buildRuntimeOperatorTemplateFromDraft(catalog[OFFICIAL_LIBRARY_KEYS[0]][actor]);
  const combo = template.skills.find(skill => skill.id === 'skill-E-1')!;
  const character = adaptRuntimeTemplateToLegacyCharacter(template);
  const config = buildConfigSnapshot({ operator: {
    id: actor, name: template.name, level: 90, potential: '0潜', element: template.element,
    mainStat: template.mainStat, subStat: template.subStat, skillConfig: { E: 'M3' },
    attributes: { level90: template.attributes }, buffs: template.buffs,
  } });
  const mobileConfig = createDefaultMobileOperatorConfig(character);
  const mobile: MobileTimelineAction = {
    id: 'mobile-combo', operatorId: actor, runtimeSkillId: combo.id, skillName: combo.displayName, skillType: 'E',
    buffs: [], buffStackCounts: {}, buffStackCountsByHitKey: {}, globallyDisabledBuffIds: [],
    disabledBuffIdsByHitKey: {}, disabledHitKeys: [], targetResistance: {},
  };
  const placedMobile = initializeMobileSkillBuffs(mobile, config);
  assert.equal(placedMobile.buffs.length, 1);
  assert.equal(placedMobile.buffStackCounts[placedMobile.buffs[0].id], 17);
  assert.equal(initializeMobileSkillBuffs(placedMobile, config), placedMobile);
  assert.equal(resolveMobileSkillTemplate(character, mobileConfig, mobile).hits[1].multiplier, 1);
  assert.equal(resolveMobileSkillTemplate(character, mobileConfig, placedMobile).hits[1].multiplier, 1 / 18);
  mobileConfig.skillLevels.E = 'L5';
  assert.equal(resolveMobileSkillTemplate(character, mobileConfig, placedMobile).hits[1].multiplier, combo.hits[1].perHitLevels?.L5);

  const empty = createEmptyTimelineData([character]);
  applyTimelineSnapshotPayload(normalizeSnapshotPayload({ selectedCharacters: [actor], timelineData: empty,
    operatorConfigPageCache: { [actor]: config } }));
  setRuntimeOperatorTemplateMap({ [actor]: template });
  const { newButton } = addSkillButton(empty, { characterId: actor, characterName: template.name,
    runtimeSkillId: combo.id, skillType: 'E', skillDisplayName: combo.displayName,
    staffIndex: 0, nodeIndex: 0, position: { x: 0, y: 0 }, customHits: combo.hits }, 'one-field');
  const stored = getSkillButtonById(newButton.id)!;
  const [buffId] = stored.selectedBuff;
  assert.deepEqual(newButton.buffIds, [buffId]);
  assert.equal(stored.buffStackCounts?.[buffId], 17);
  assert.equal(stored.combatFacts?.currentPeriodicDamage, true);
  const report = () => buildDamageReportSnapshot({ includeRdps: false }).buttons[0];
  const full = report();
  assert.equal(full.hits.length, 19);
  for (const tick of full.hits.slice(1)) near(tick.expected, full.hits[1].expected);

  const archived = getCurrentTimelineSnapshotPayload()!;
  applyTimelineSnapshotPayload(JSON.parse(JSON.stringify(archived)));
  assert.deepEqual(report().hits, full.hits);

  setBuffStackOnButton(newButton.id, buffId, 2);
  const partial = report();
  assert.equal(partial.hits.length, 4);
  near(partial.expected, full.hits[0].expected + 3 * full.hits[1].expected);
  removeBuffFromButton(newButton.id, buffId);
  near(report().expected, full.hits[0].expected + full.hits[1].expected);

  // An unversioned old rotation on a fresh install still counts the former total on its original line.
  const legacy = structuredClone(archived);
  const oldField = legacy.skillButtonTable[newButton.id];
  oldField.combatFacts = undefined;
  oldField.customHits = undefined;
  oldField.selectedBuff = [];
  oldField.panelConfig = { selectedBuff: [] };
  oldField.buffStackCounts = {};
  legacy.allBuffList = [];
  applyTimelineSnapshotPayload(legacy);
  assert.equal(report().hits.length, 2);
  near(report().expected, full.expected);
} finally {
  Object.assign(safeSessionStorage, oldMethods);
  for (const [key] of persistentWorkspaceStorage.entries()) persistentWorkspaceStorage.removeItem(key);
  for (const [key, value] of oldWorkspace) persistentWorkspaceStorage.setItem(key, value);
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}
