import { normalizeWeaponType } from '../../src/core/domain/weaponType.ts';

export function auditWeaponTypes(operators, weapons) {
  const supported = new Set(Object.values(operators).map(operator => normalizeWeaponType(operator?.weapon)).filter(Boolean));
  return Object.entries(weapons).flatMap(([id, weapon]) => supported.has(normalizeWeaponType(weapon?.type)) ? [] : [{
    id, name: weapon?.name ?? id, type: weapon?.type ?? '', message: '武器类型没有对应干员。',
  }]);
}
