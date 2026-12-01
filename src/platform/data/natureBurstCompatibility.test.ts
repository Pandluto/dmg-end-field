import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAnomalyDamageSegments } from '../../components/CanvasBoard/skillButtonAnomalyDamage';
import { buildConfigSnapshot } from '../../core/calculators/operatorPanelCalculator';
import { addBuffToButton } from '../../core/services/buffService';
import { buildDamageReportSnapshot } from '../../core/services/damageReportService';
import { targetArrowfieldFragility } from '../../core/services/natureBurstBuff';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import type { DamageBonusSnapshot, PersistedAnomalyCard, PersistedSkillButton, SkillButtonBuff } from '../../types/storage';
import { getAllBuffList, getSkillButtonTable, safeSessionStorage, setRuntimeOperatorTemplateMap } from '../../utils/storage';
import { applyTimelineSnapshotPayload, normalizeSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { persistentWorkspaceStorage } from '../storage/persistentStorage';
import { timelineCatalogWarnings } from './timelineCatalogWarnings';

const session = new Map<string, string>();
const methods = { ...safeSessionStorage };
const originalWorkspace = persistentWorkspaceStorage.entries();
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`);

try {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { href: 'http://localhost/' } } });
  safeSessionStorage.getItem = (key) => session.get(key) ?? null;
  safeSessionStorage.setItem = (key, value) => { session.set(key, value); };
  safeSessionStorage.removeItem = (key) => { session.delete(key); };

  const actor = 'tifeng';
  const data = JSON.parse(readFileSync('public/data/default-local-data.json', 'utf8')).storage.local;
  const template = buildRuntimeOperatorTemplateFromDraft(data[OFFICIAL_LIBRARY_KEYS[0]][actor]);
  const skill = template.skills.find((entry) => entry.id === 'skill-A-5')!;
  const config = buildConfigSnapshot({ operator: {
    id: actor, name: template.name, level: 90, potential: '0潜', element: template.element,
    mainStat: template.mainStat, subStat: template.subStat,
    attributes: { level90: template.attributes },
  } });
  const burst: PersistedAnomalyCard = {
    id: 'nature-burst', key: 'magic-burst', label: '法术爆发', kind: 'damage', category: 'magic',
    level: 1, primaryText: '', secondaryText: '', selectedBuffIds: [],
  };
  const corrosion: PersistedAnomalyCard = { ...burst, id: 'corrosion', key: 'corrosion', label: '腐蚀' };
  const enhanced: SkillButtonBuff & { effectKind: 'extraHit'; extraHitConfig: NonNullable<SkillButtonBuff['extraHitConfig']> } = {
    id: 'enhanced', name: 'enhanced', displayName: '强化爆发', sourceName: '提弗洛斯', refCount: 1,
    effectKind: 'extraHit',
    extraHitConfig: {
      key: 'tifuluosi-enhanced-burst-nature-attached', damageType: 'nature', skillType: '',
      trigger: 'physicalAbnormal', formulaMode: 'sourceSkill', levelCurve: 'artsBurst',
      baseMultiplier: 2.08, imbalanceValue: 0, cooldownSeconds: 0,
    },
  };
  const arrowTick = { ...enhanced, id: 'tick', name: 'tick', displayName: '箭阵持续',
    extraHitConfig: { ...enhanced.extraHitConfig, formulaMode: 'inherited' as const, baseMultiplier: 1 } };
  const button: PersistedSkillButton = {
    id: 'shot', characterId: actor, characterName: template.name, skillType: 'A', runtimeSkillId: skill.id,
    skillDisplayName: skill.displayName, customHits: skill.hits,
    nodeIndex: 0, nodeNumber: 1, staffIndex: 0, position: { x: 0, y: 0 },
    selectedBuff: [enhanced.id, arrowTick.id], runtimeSnapshot: null,
    anomalyConfig: { selectedDamages: [burst, corrosion], selectedStatuses: [], selectedStateSnapshotIds: [] },
  };
  const payload = normalizeSnapshotPayload({
    selectedCharacters: [actor],
    timelineData: { version: '1', createdAt: 1, updatedAt: 1,
      staffLines: [{ staffIndex: 0, characterName: template.name, buttons: [button], occupiedNodes: [0] }] },
    skillButtonTable: { [button.id]: button },
    allBuffList: [enhanced, arrowTick],
    anomalyStateSnapshots: [],
    characterInputMap: {}, characterComputedMap: {}, characterDisplayCacheMap: {}, operatorConfigPageCache: { [actor]: config },
  });
  const candidates = [
    ['skill', 'tifuluosi-chain-nature-burst-fragile', '野棘丛生·箭阵自然爆发易伤+10%', 0.1],
    ['potential', 'tifuluosi-p3-nature-burst-fragile', '三潜·箭阵自然爆发易伤+6%', 0.06],
  ].map(([group, key, label, value]) => ({
    name: `operator-studio:${actor}:${group}:${key}`, displayName: String(label),
    type: 'natureFragile', value: Number(value), sourceName: template.name, source: template.name,
    ownerBuffDomain: 'operator' as const, ownerCharacterId: actor, refCount: 1,
  }));
  assert.equal(targetArrowfieldFragility<SkillButtonBuff>({
    ...candidates[0], id: 'mobile-operator:tifeng:skill:tifuluosi-chain-nature-burst-fragile',
    name: candidates[0].displayName,
  }).target?.mode, 'natureBurst');
  const report = () => buildDamageReportSnapshot({ includeRdps: false }).buttons.find((entry) => entry.id === button.id)!;
  const damage = (row: ReturnType<typeof report>, text: string) => row.hits.find((hit) => hit.title.includes(text))!.expected;

  applyTimelineSnapshotPayload(payload);
  setRuntimeOperatorTemplateMap({ [actor]: template });
  const base = report();
  assert.ok(base.expected > 0);
  const mounted = candidates.map((buff) => addBuffToButton(button.id, buff).buffId!);
  assert.ok(mounted.every(Boolean));
  const saved = { ...payload, skillButtonTable: getSkillButtonTable(), allBuffList: getAllBuffList() };
  assert.deepEqual(saved.allBuffList.filter((buff) => mounted.includes(buff.id)).map((buff) => buff.target?.mode), ['natureBurst', 'natureBurst']);
  assert.equal(timelineCatalogWarnings(saved).length, 0);

  // Normal hits and other natural damage should stay unchanged.
  const scoped = report();
  for (const key of ['空中普攻', '腐蚀', '箭阵持续']) {
    assert.equal(damage(scoped, key), damage(base, key));
  }
  // Both forms of natural burst receive +10% and +6%.
  for (const key of ['法术爆发', '强化爆发']) near(damage(scoped, key), damage(base, key) * 1.16);
  const detailRows = buildAnomalyDamageSegments({
    element: 'nature', buttonCharacterId: actor, panelBase: null,
    panelData: { atk: 1000, critRate: 0, critDmg: 0.5 }, hitCards: [],
    selectedAnomalyDamages: [burst, corrosion],
    fullCombinedModifierBuffList: saved.allBuffList.filter((buff) => mounted.includes(buff.id)),
    extraHitBuffList: [enhanced, arrowTick], damageBonus: {} as DamageBonusSnapshot, targetResistance: {},
    manuallyDisabledBuffIdsBySegmentKey: {}, getEffectiveCharacterSourceSkillBoost: () => 0,
  });
  assert.deepEqual(detailRows.map((row) => row.appliedBuffTags.length), [2, 0, 2, 0]);

  // A JSON archive with the old all-hit definitions still uses its saved scope.
  const legacy = JSON.parse(JSON.stringify({
    ...saved,
    allBuffList: saved.allBuffList.map((buff) => mounted.includes(buff.id) ? { ...buff, target: undefined } : buff),
  })) as typeof saved;
  applyTimelineSnapshotPayload(legacy);
  const legacyReport = report();
  near(damage(legacyReport, '空中普攻'), damage(base, '空中普攻') * 1.16);
  assert.ok(timelineCatalogWarnings(legacy).some((text) => text.includes('沿用旧存档')));
  assert.equal(addBuffToButton(button.id, candidates[0]).isDuplicate, true);
  assert.equal(report().expected, legacyReport.expected);
  applyTimelineSnapshotPayload(JSON.parse(JSON.stringify(legacy)));
  assert.deepEqual(report().hits, legacyReport.hits);
  applyTimelineSnapshotPayload(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(report().hits, scoped.hits);
} finally {
  Object.assign(safeSessionStorage, methods);
  for (const [key] of persistentWorkspaceStorage.entries()) persistentWorkspaceStorage.removeItem(key);
  for (const [key, value] of originalWorkspace) persistentWorkspaceStorage.setItem(key, value);
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
}
