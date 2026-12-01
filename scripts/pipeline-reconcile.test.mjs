import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditArrowfieldTicks, reconcileRelease } from './lib/pipeline-reconcile.mjs';
import { applyTyphoeaArrowfieldCorrection, readTyphoeaArrowfield, typhoeaArrowfield } from './lib/ake-typhoea-multiplier-corrections.mjs';
import { evaluateTerms, sourceValues } from './lib/ake-workbench-effect-audit.mjs';
import { weaponEffectMappings } from './data/ake-workbench-effect-mappings.mjs';

const version = '20261130.230659.f14447a1801c';
const base = '/api/ai/v1/';
const manifestHref = base + 'manifest.json';
const operatorHref = base + 'operators/operator.json';
const manifest = {
  officialResourceVersion: version,
  resources: { operators: { href: base + 'operators.json' }, weapons: { href: base + 'weapons.json' }, 'gear-sets': { href: base + 'gear-sets.json' } },
};
const operator = { id: 'operator', name: '干员甲', skills: [{ name: 'B 战技', buttons: ['战技'], multipliers: '250%' }] };
const archive = { storage: { local: {
  'def.operator-editor.library.v1': { operator: { name: '干员甲', skills: {
    'skill-B-1': { buttonType: 'B', displayName: '战技', hitMeta: { hit1: { levels: { M3: 2.5 } } } },
  } } },
  'def.weapon-sheet.library.v1': {},
  'def.equipment-sheet.library.v1': { gearSets: {} },
} } };
const generated = new Map([
  [manifestHref, manifest], [operatorHref, operator], [base + 'operators.json', { items: [{ id: 'operator', name: '干员甲' }] }],
  [base + 'weapons.json', { items: [] }], [base + 'gear-sets.json', { items: [] }],
]);

test('matching published and package coefficients pass the reconciliation', async () => {
  const result = await reconcileRelease({ version, archive, generated, published: generated });
  assert.equal(result.ok, true);
  assert.equal(result.coverage.operatorSkillRows, 1);
});

test('wrong reference release fails even when resource IDs match', async () => {
  const published = new Map(generated);
  published.set(manifestHref, { ...manifest, officialResourceVersion: '20261128.223731.acea22ef8bb2' });
  const result = await reconcileRelease({ version, archive, generated, published });
  assert.equal(result.ok, false);
  assert.equal(result.issues[0].code, 'reference-version');
});

test('periodic damage uses the execution divisor and blocks the old full multiplier on each tick', () => {
  const { operator, source, field, skill, hit, effect, legacyEffect } = typhoeaArrowfield;
  const patches = { [source]: { SkillPatchDataBundle: Array.from({ length: 12 }, (_, i) => ({
    level: i + 1, blackboard: [{ key: field, value: (i + 1) / 12 }],
  })) } };
  const execution = { actionGroupData: { timelineActions: [{ _sequenceActionData: { actionData: [
    { isEnable: true, $type: 'SimpleCalcBBAction', key: field, operation: 'Divide',
      value1: { useBlackboardKey: true, blackboardKey: field }, value2: { useBlackboardKey: false, value: 18 } },
    { isEnable: true, $type: 'ChannelingAction', maxCountPerTarget: 18, triggerInterval: 1 / 3,
      actionOnTick: { actionData: [{ isEnable: true, damageUnits: [{ atkScale: { useBlackboardKey: true, blackboardKey: field } }] }] } },
  ] } }] } };
  const row = { name: '提弗洛斯', skills: { [skill]: { hitMeta: { [hit]: { levels: { M3: 1 } } } } },
    buffs: { skill: { effects: { [legacyEffect]: {} } } } };
  const candidate = { storage: { local: { 'def.operator-editor.library.v1': { [operator]: row } } } };
  assert.ok(auditArrowfieldTicks(row, patches, execution).issues.some(issue => issue.code === 'periodic-tick-total'));
  applyTyphoeaArrowfieldCorrection(candidate, patches, execution);
  assert.deepEqual(auditArrowfieldTicks(row, patches, execution), { ranks: 12, issues: [] });
  assert.equal(row.buffs.skill.effects[legacyEffect], undefined);
  assert.equal(row.buffs.skill.effects[effect].maxStacks, 17);
  const first = row.skills[skill].hitMeta[hit];
  first.perHitLevels = { ...first.perHitLevels, M3: 1 };
  assert.deepEqual(auditArrowfieldTicks(row, patches, execution).issues, [{
    code: 'periodic-tick-total', item: row.name, field: '野棘丛生 / M3', publicValue: 1, packageValue: { firstTotal: 18, addedTotal: 1 },
  }]);
  const actions = execution.actionGroupData.timelineActions[0]._sequenceActionData.actionData;
  actions[0].value2.value = actions[1].maxCountPerTarget = 12;
  assert.equal(readTyphoeaArrowfield(patches, execution).levels.M3, 1 / 12);
  actions[0].value2.useBlackboardKey = true;
  assert.throws(() => readTyphoeaArrowfield(patches, execution), /单跳除数/);
});

test('changed public multiplier reports the exact item and both values', async () => {
  const published = new Map(generated);
  published.set(operatorHref, { ...operator, skills: [{ ...operator.skills[0], multipliers: '251%' }] });
  const result = await reconcileRelease({ version, archive, generated, published });
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.find(issue => issue.code === 'skill-multiplier'), {
    code: 'skill-multiplier', item: '干员甲', field: 'B 战技 / M3', publicValue: [2.51], packageValue: [[2.5]],
  });
});

test('equipment reconciliation normalizes display units and checks full source precision', async () => {
  const gearHref = base + 'gear-sets/gear.json';
  const exact = 0.1232142857142857;
  const values = [exact, 0.1355357142857143, 0.14785714285714285, 0.16017857142857142];
  const rankMap = values => Object.fromEntries(values.map((value, rank) => [rank, value]));
  const archiveWithGear = structuredClone(archive);
  const piece = { name: '装备甲', fixedStat: { value: 48 }, effects: { effect1: { effectId: 'effect1', levels: rankMap(values) } } };
  archiveWithGear.storage.local['def.equipment-sheet.library.v1'].gearSets.gear = { name: '套装甲', equipments: { piece } };
  const equipmentSources = new Map([[piece.name, {
    displayBaseAttrModifier: { attrValue: 48 },
    displayAttrModifiers: [{ attrIndex: 3, enhancedAttrIndex: 2, attrType: 44, modifierType: 5 }],
    equipAttrModifiers: [{ attrIndex: 2, attrType: 44, modifierType: 5, attrValues: values }],
  }]]);
  const routes = new Map(generated);
  routes.set(base + 'gear-sets.json', { items: [{ id: 'gear', name: '套装甲' }] });
  routes.set(gearHref, { id: 'gear', name: '套装甲', effects: [],
    pieces: [{ name: piece.name, defense: 48, attributes: ['充能 12.32143% / 0.1355357 / 14.7857% / 16.01786%'] }] });
  const reconcile = () => reconcileRelease({ version, archive: archiveWithGear, generated: routes, published: routes, equipmentSources });
  assert.equal((await reconcile()).ok, true);
  piece.effects.effect1.levels[0] = 0.1232143;
  assert.deepEqual((await reconcile()).issues.map(issue => issue.code), ['equipment-rank']);
  piece.effects.effect1.levels[0] = 0.001232;
  assert.deepEqual((await reconcile()).issues.map(issue => issue.code), ['equipment-rank']);
});

test('mapped candidate ranks use original fields, including per-target and full-stack formulas', () => {
  const original = { sk_wpn_funnel_0011: { SkillPatchDataBundle: [
    { level: 8, blackboard: [{ key: 'spell_dmg_up', value: 0.288 }, { key: 'spell_dmg_up2', value: 0.084 }] },
    { level: 9, blackboard: [{ key: 'spell_dmg_up', value: 0.336 }, { key: 'spell_dmg_up2', value: 0.098 }] },
  ] } };
  const mission = weaponEffectMappings.wpn_funnel_0011;
  assert.ok(Math.abs(evaluateTerms(mission.buttons.effect2, sourceValues(original, mission.source, 9)) - 0.434) < 1e-12);
  assert.ok(Math.abs(evaluateTerms(mission.buttons.effect4, sourceValues(original, mission.source, 9)) - 0.63) < 1e-12);
  const wolf = weaponEffectMappings.wpn_sword_0022;
  assert.ok(Math.abs(evaluateTerms(wolf.buttons.effect34, { dmg_up: 0.028, dmg_up2: 0.672, max_stack: 16 }) - 1.12) < 1e-12);
  assert.throws(() => evaluateTerms(wolf.buttons.effect34, { dmg_up: 0.028, dmg_up2: 0.672 }), /max_stack/);
  assert.throws(() => sourceValues(original, mission.source, 7), /7/);
});
