import assert from 'node:assert/strict';
import type { SkillButtonBuff } from '../../types/storage';
import { calculateBuffTotals } from './buffCalculator';
import { calculateHitBuffZones } from './buffZoneCalculator';
import type { DamageBonusSnapshot } from '../../types/storage';
import {
  isLegacyOperatorConditionalSkill, resolveOperatorActionBuffs, resolveOperatorActionHits, resolveOperatorPotentialBuffs,
} from './operatorConditionalMultiplier';
import type { ResolvedHitTemplate } from './skillDamage.types';
import { normalizeCombatFacts } from './timelineMechanics';
import publishedSkillBuffs from '../data/publishedOperatorSkillBuffs.json';
import { normalizeExtraHitConfig } from '../services/buffExtraHit';
import { buildConfigSnapshot } from './operatorPanelCalculator';
import { resolveDesktopOperatorActionBuffs } from '../services/skillDamageTemplateResolver';
import { buildRuntimeOperatorTemplateFromDraft, createDefaultDraft } from '../services/operatorTemplateAdapter';
import { safeSessionStorage, setCharacterInput, setOperatorConfigPageCache, setRuntimeOperatorTemplateMap } from '../../utils/storage';

const sui = 'chr_0036_jsspsi';
const sweetpie = 'chr_0040_sweetpie';
const purrche = 'chr_0038_purrche';
const minghe = 'chr_0037_minghe';

function countable(ownerCharacterId: string, id: string, value: number, maxStacks: number): SkillButtonBuff {
  return { id, ownerCharacterId, name: `operator-studio:${ownerCharacterId}:skill:${id}`, displayName: id,
    type: 'multiplierBonus', category: 'countable', refCount: 1, value, maxStacks };
}

const base: ResolvedHitTemplate = { key: 'hit1', displayName: '基础', multiplier: 3.33, element: 'fire', skillType: 'E' };
const suiBuff = countable(sui, 'sui-infliction-per-layer', 1, 4);
const suiScope = { operatorId: sui, runtimeSkillId: 'skill-E-1', potential: '0潜', multiplierOf: () => 0.44 };
const [suiL1Buff] = resolveOperatorActionBuffs([suiBuff], suiScope);
assert.equal(suiL1Buff.value, 0.44);
const mobileSuiBuff = { ...suiBuff, id: `mobile-operator:${sui}:skill:sui-infliction-per-layer`, name: '成竹在胸·每层附着额外倍率' };
assert.equal(resolveOperatorActionBuffs([mobileSuiBuff], suiScope)[0].value, 0.44);
assert.equal(calculateBuffTotals([suiL1Buff], { [suiBuff.id]: 2 }).multiplierBonus + base.multiplier, 4.21);
const m3Scope = { ...suiScope, potential: '满潜', multiplierOf: () => 1 };
assert.equal(resolveOperatorActionHits([base], m3Scope)[0].multiplier, (3.33 + 1) * 1.15);
assert.equal(resolveOperatorActionBuffs([suiBuff], m3Scope)[0].value, 1.15);
assert.equal(resolveOperatorActionHits([base], { ...m3Scope, legacyLayerActionPresent: true })[0].multiplier, 3.33 * 1.15);
assert.deepEqual(resolveOperatorActionBuffs([suiBuff], { ...suiScope, legacyLayerActionPresent: true }), []);
assert.deepEqual(resolveOperatorActionBuffs([suiBuff], { ...suiScope, runtimeSkillId: 'skill-E-2' }), []);

const sweetpieBuff = countable(sweetpie, 'sweetpie-fervor-per-layer', 1, 3);
const sweetpieScope = { operatorId: sweetpie, runtimeSkillId: 'skill-B-1', potential: '3潜', multiplierOf: () => 0.8 };
const [sweetpieL9Buff] = resolveOperatorActionBuffs([sweetpieBuff], sweetpieScope);
assert.equal(calculateBuffTotals([sweetpieL9Buff], { [sweetpieBuff.id]: 9 }).multiplierBonus, 0.8 * 1.2 * 3);
const luoxiBuff = countable('luoxi', 'luoxi-infliction-per-layer', 1.8, 4);
const [luoxiL1Buff] = resolveOperatorActionBuffs([luoxiBuff], { operatorId: 'luoxi', runtimeSkillId: 'skill-E-2', multiplierOf: () => 0.8 });
assert.equal(calculateBuffTotals([luoxiL1Buff], { [luoxiBuff.id]: 2 }).multiplierBonus, 1.6);

const weaponReturn: SkillButtonBuff = { ...countable(sweetpie, 'weapon-return', 0.015, 3), type: 'magicDmgBonus' };
const [rankedWeaponReturn] = resolveOperatorPotentialBuffs([weaponReturn], () => '1潜');
assert.equal(rankedWeaponReturn.value, 0.035);
const totals = calculateBuffTotals([rankedWeaponReturn], { [weaponReturn.id]: 2 });
assert.equal(totals.magicDmgBonus, 0.07);
assert.equal(totals.natureDmgBonus, 0.07);
assert.equal(totals.fireDmgBonus, 0);
for (const [element, expected] of [['nature', 0.14], ['fire', 0.07], ['physical', 0]] as const) {
  const zones = calculateHitBuffZones({ context: { element, skillType: 'B' }, buffs: [rankedWeaponReturn],
    stackCounts: { [weaponReturn.id]: 2 }, damageBonus: {} as DamageBonusSnapshot, baseSkillMultiplier: 1 });
  assert.equal(zones.damageBonus.additiveTotal, expected);
}
const plainMagic = { ...weaponReturn, name: 'plain-magic' };
assert.equal(calculateBuffTotals([plainMagic], { [plainMagic.id]: 2 }).natureDmgBonus, 0);

const gift: SkillButtonBuff = { ...countable(purrche, 'purrche-ultimate-special-gift', 0, 1), effectKind: 'extraHit',
  extraHitConfig: { key: 'gift', skillType: 'Q', damageType: 'physical', baseMultiplier: 6,
    imbalanceValue: 0, cooldownSeconds: 0, trigger: 'physicalAbnormal' } };
const giftScope = { operatorId: purrche, runtimeSkillId: 'skill-Q-4', potential: '5潜', multiplierOf: () => 2.48 };
assert.equal(resolveOperatorActionBuffs([gift], giftScope)[0].extraHitConfig?.baseMultiplier, 2.48 * 1.2);
assert.deepEqual(resolveOperatorActionBuffs([gift], { ...giftScope, runtimeSkillId: 'skill-Q-3' }), []);
assert.deepEqual(resolveOperatorActionBuffs([gift], { ...giftScope, operatorId: sui }), []);

const crystalEffect = publishedSkillBuffs.guanliyuan['endministrator-crystal-shatter'];
const crystal: SkillButtonBuff = {
  id: 'crystal', name: 'operator-studio:guanliyuan:skill:endministrator-crystal-shatter',
  ownerCharacterId: 'guanliyuan', ownerBuffGroup: 'skill', refCount: 1,
  effectKind: 'extraHit', extraHitConfig: normalizeExtraHitConfig(crystalEffect.extraHitConfig),
};
const admin = createDefaultDraft();
admin.id = 'guanliyuan';
admin.buffs.skill.effects[crystalEffect.effectId] = {
  ...crystalEffect, schemaVersion: 2, category: 'condition', effectKind: 'extraHit',
  valueMode: 'fixed', levelSourceSkill: 'E', extraHitConfig: crystal.extraHitConfig,
};
const adminTemplate = buildRuntimeOperatorTemplateFromDraft(admin);
const session = new Map<string, string>();
const originalGet = safeSessionStorage.getItem;
const originalSet = safeSessionStorage.setItem;
try {
  safeSessionStorage.getItem = (key) => session.get(key) ?? null;
  safeSessionStorage.setItem = (key, value) => { session.set(key, value); };
  setRuntimeOperatorTemplateMap({ [admin.id]: adminTemplate });
  setCharacterInput(admin.id, { potential: '0潜', skillLevels: { A: 'M3', B: 'M3', E: 'M3', Q: 'M3', Dot: 'M3' },
    weapon: { name: '', potentialMode: 'P0' }, equipment: {} });
  for (const [level, multiplier] of [['L1', 1.78], ['M2', 3.69], ['M3', 4]] as const) {
    const snapshot = buildConfigSnapshot({ operator: { id: admin.id, name: admin.name, level: 90, potential: '0潜',
      attributes: {}, buffs: adminTemplate.buffs, skillConfig: { B: 'M3', E: level } } });
    setOperatorConfigPageCache({ [admin.id]: snapshot });
    const [result] = resolveDesktopOperatorActionBuffs([crystal], admin.id, 'skill-B-1', false);
    assert.equal(result.extraHitConfig?.baseMultiplier, multiplier);
    assert.equal(result.extraHitConfig?.damageType, 'physical');
  }
} finally {
  safeSessionStorage.getItem = originalGet;
  safeSessionStorage.setItem = originalSet;
}

const sprint = [{ ...base, multiplier: 1.75 }, { ...base, key: 'hit2', multiplier: 3 }];
const sprintScope = { operatorId: minghe, runtimeSkillId: 'skill-Q-1', multiplierOf: () => undefined };
assert.deepEqual(resolveOperatorActionHits(sprint, sprintScope, 2).map(({ multiplier }) => multiplier), [0.5, 3]);
assert.deepEqual(resolveOperatorActionHits(sprint, sprintScope, 0).map(({ multiplier }) => multiplier), [0, 3]);
assert.equal(resolveOperatorActionHits(sprint, sprintScope, 7), sprint);
const sourcedSprint = [{ ...sprint[0], multiplier: 0.78, perHitMultiplier: 0.11 }, sprint[1]];
assert.equal(resolveOperatorActionHits(sourcedSprint, sprintScope), sourcedSprint);
assert.deepEqual(resolveOperatorActionHits(sourcedSprint, sprintScope, 2).map(({ multiplier }) => multiplier), [0.22, 3]);
assert.deepEqual(resolveOperatorActionHits(sourcedSprint, sprintScope, 7).map(({ multiplier }) => multiplier), [0.77, 3]);
assert.equal(normalizeCombatFacts({ mingheSprintHits: 0 })?.mingheSprintHits, 0);
assert.equal(normalizeCombatFacts({ mingheSprintHits: 8 }), undefined);

assert.equal(isLegacyOperatorConditionalSkill('luoxi', 'skill-E-3'), true);
assert.equal(isLegacyOperatorConditionalSkill('luoxi', 'skill-E-2'), false);
assert.equal(isLegacyOperatorConditionalSkill('kamiao', 'skill-E-2'), true);
assert.equal(isLegacyOperatorConditionalSkill('kamiao', 'skill-B-2'), false);
assert.equal(isLegacyOperatorConditionalSkill(purrche, 'skill-Q-3'), true);
assert.equal(isLegacyOperatorConditionalSkill(purrche, 'skill-Q-4'), false);

console.log('Per-level standard Buff multipliers, gift routing, dual weapon-return totals and legacy exclusion: PASS');
