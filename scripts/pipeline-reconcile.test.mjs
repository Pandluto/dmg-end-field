import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcileRelease } from './lib/pipeline-reconcile.mjs';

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

test('changed public multiplier reports the exact item and both values', async () => {
  const published = new Map(generated);
  published.set(operatorHref, { ...operator, skills: [{ ...operator.skills[0], multipliers: '251%' }] });
  const result = await reconcileRelease({ version, archive, generated, published });
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.find(issue => issue.code === 'skill-multiplier'), {
    code: 'skill-multiplier', item: '干员甲', field: 'B 战技 / M3', publicValue: [2.51], packageValue: [[2.5]],
  });
});
