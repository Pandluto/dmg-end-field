import { weaponEffectMappings, fixedGearEffectMappings } from '../data/ake-workbench-effect-mappings.mjs';

export const weaponRanks = Array.from({ length: 9 }, (_, i) => i + 1);
export const skillRanks = [...Array.from({ length: 9 }, (_, i) => `L${i + 1}`), 'M1', 'M2', 'M3'];
export const mingheSprint = {
  operator: 'chr_0037_minghe', skill: 'skill-Q-1', hit: 'hit1',
  source: 'chr_0037_minghe_ultimate_skill', key: 'atk_scale',
};

export function sourceValues(table, skill, rank) {
  const rows = table[skill]?.SkillPatchDataBundle?.filter(row => row.level === rank) ?? [];
  if (rows.length !== 1) throw new Error(`${skill} 缺少唯一原表档位 ${rank}`);
  return Object.fromEntries(rows[0].blackboard.map(entry => [entry.key, entry.value]));
}

export function evaluateTerms(terms, values) {
  const get = key => {
    const raw = values[key];
    if (!Number.isFinite(raw)) throw new Error(`原表缺少数值字段 ${key}`);
    return raw;
  };
  return Object.entries(terms).reduce((sum, [key, factor]) => sum + get(key) * (typeof factor === 'number' ? factor : get(factor)), 0);
}

// Some established cards were recorded from decimal display values. This only
// tolerates float32 noise and display rounding, not a missing or wrong rank.
const close = (expected, actual) => Number.isFinite(actual)
  && Math.abs(expected - actual) <= Math.max(1e-7, 2 ** -23 * Math.abs(expected));
const matches = (expected, actual) => expected.length === actual.length
  && expected.every((value, index) => close(value, actual[index]));

export function auditMappedEffects(archive, table) {
  const local = archive.storage.local;
  const weapons = local['def.weapon-sheet.library.v1'];
  const equipment = local['def.equipment-sheet.library.v1'].gearSets;
  const operators = local['def.operator-editor.library.v1'];
  const checks = [];
  const issues = [];
  function compare(row) {
    checks.push(row);
    if (!matches(row.expected, row.actual) || (row.expectedType && row.expectedType !== row.actualType)
        || (row.expectedCategory && row.expectedCategory !== row.actualCategory)
        || (row.expectedStackCap !== undefined && row.expectedStackCap !== row.actualStackCap)
        || (!row.expected.length)) {
      issues.push({ code: 'mapped-effect', item: row.item, field: row.field,
        publicValue: row.expected, packageValue: row.actual, source: row.source, terms: row.terms,
        expectedType: row.expectedType, actualType: row.actualType,
        expectedCategory: row.expectedCategory, actualCategory: row.actualCategory,
        expectedStackCap: row.expectedStackCap, actualStackCap: row.actualStackCap });
    }
  }
  for (const [id, mapping] of Object.entries(weaponEffectMappings)) {
    const row = weapons[id];
    const source = weaponRanks.map(rank => sourceValues(table, mapping.source, rank));
    for (const [key, terms] of Object.entries(mapping.buttons)) {
      const button = row?.skills?.skill3?.effects?.[key];
      const stackKey = mapping.stackCaps?.[key];
      const stackCaps = stackKey ? source.map(values => evaluateTerms({ [stackKey]: 1 }, values)) : [];
      compare({ item: row?.name ?? id, field: `${button?.name ?? key} / R1–R9`, id: key, source: mapping.source, terms,
        expected: source.map(values => evaluateTerms(terms, values)),
        actual: weaponRanks.map(rank => button?.levels?.[rank] ?? null),
        expectedType: mapping.types?.[key], actualType: button?.type,
        expectedStackCap: stackKey ? stackCaps[0] : undefined,
        actualStackCap: stackCaps.every(value => value === button?.maxStacks) ? button?.maxStacks : null });
    }
  }
  for (const [id, mapping] of Object.entries(fixedGearEffectMappings)) {
    const row = equipment[id];
    const button = row?.threePieceBuffs?.[mapping.button];
    const terms = { [mapping.key]: 1 };
    compare({ item: row?.name ?? id, field: mapping.field, id: mapping.button, source: mapping.source, terms,
      expected: [evaluateTerms(terms, sourceValues(table, mapping.source, 1))], actual: [button?.value ?? null],
      expectedType: mapping.type, actualType: button?.typeKey ?? button?.type,
      expectedCategory: mapping.category, actualCategory: button?.category });
  }
  const { operator, skill, hit, source, key } = mingheSprint;
  const row = operators[operator];
  const sprint = row?.skills?.[skill]?.hitMeta?.[hit];
  for (const [field, sourceKey, levels] of [
    ['默认冲刺合计', 'display_atk_scale', sprint?.levels],
    ['每次冲刺', key, sprint?.perHitLevels],
  ]) {
    const terms = { [sourceKey]: 1 };
    compare({ item: row?.name ?? operator, field: `裂天·${field} L1–M3`, id: hit, source, terms,
      expected: skillRanks.map((_, index) => evaluateTerms(terms, sourceValues(table, source, index + 1))),
      actual: skillRanks.map(rank => levels?.[rank] ?? null) });
  }
  return { checks, issues };
}
