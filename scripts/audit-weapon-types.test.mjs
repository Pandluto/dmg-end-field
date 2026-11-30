import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normalizeWeaponType } from '../src/core/domain/weaponType.ts';
import { auditWeaponTypes } from './lib/audit-weapon-types.mjs';

test('official spell units remain selectable and weapon types match the operator catalog', () => {
  const { storage: { local } } = JSON.parse(readFileSync(new URL('../public/data/default-local-data.json', import.meta.url), 'utf8'));
  const operators = local['def.operator-editor.library.v1'];
  const weapons = local['def.weapon-sheet.library.v1'];
  for (const name of ['寒夜幽影', '苦难的尽头']) {
    const weapon = Object.values(weapons).find(entry => entry.name === name);
    assert.ok(weapon, name);
    assert.equal(normalizeWeaponType(weapon.type), normalizeWeaponType(operators.tifeng.weapon));
  }
  assert.notEqual(normalizeWeaponType('手铳'), normalizeWeaponType(operators.tifeng.weapon));
  assert.deepEqual(auditWeaponTypes(operators, weapons), []);
  assert.deepEqual(auditWeaponTypes(operators, { invalid: { name: '反例', type: '未登记类型' } }), [
    { id: 'invalid', name: '反例', type: '未登记类型', message: '武器类型没有对应干员。' },
  ]);
});
