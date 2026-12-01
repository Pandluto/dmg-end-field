import { skillRanks, sourceValues } from './ake-workbench-effect-audit.mjs';

const operatorLibrary = 'def.operator-editor.library.v1';
const airborneSkills = ['skill-A-2', 'skill-A-5', 'skill-A-6'];
export const typhoeaArrowfield = {
  operator: 'tifeng', skill: 'skill-E-1', hit: 'hit2', source: 'chr_0034_typhoea_combo_skill',
  execution: 'chr_0034_typhoea_combo_persistentdamage', field: 'atk_scale_persistent',
  legacyEffect: 'tifuluosi-arrowfield-additional-ticks', effect: 'tifuluosi-arrowfield-ticks-per-hit',
};

export const typhoeaMultiplierFields = [
  ['talent', 'tifuluosi-hunter-arrow-multiplier', 'talent_1_3', 'atk_scale_enhence'],
  ['potential', 'tifuluosi-p1-aerial-normal-multiplier', 'potential_1', 'atk_scale_base'],
];

export function applyTyphoeaMultiplierCorrections(archive, source) {
  const buffs = archive.storage.local[operatorLibrary].tifeng.buffs;
  for (const [group, id, sourceId, key] of typhoeaMultiplierFields) {
    const values = source[`chr_0034_typhoea_${sourceId}`].dataList
      .map(entry => entry.skillBbModifier)
      .filter(modifier => modifier.bbKey === key)
      .map(modifier => modifier.floatValue);
    if (values.length !== 5 || !values.every(value => value === values[0] && value > 0)) {
      throw new Error(`提弗洛斯原表 ${key} 的段数或倍率不一致。`);
    }
    const effect = buffs[group].effects[id];
    const coefficient = Number(values[0].toFixed(7));
    effect.type = 'multiplierBonus';
    effect.multiplier = { coefficient };
    effect.manualOperatorCard = true;
    effect.manualEffects = airborneSkills.map(skill => ({ field: 'multiplier', op: 'multiply', skill, value: coefficient }));
  }
}

export function readTyphoeaArrowfield(skillPatches, execution) {
  const { source, field } = typhoeaArrowfield;
  const actions = (execution?.actionGroupData?.timelineActions ?? []).flatMap(group => group._sequenceActionData?.actionData ?? []);
  const [channel, ...otherChannels] = actions.filter(action => action.isEnable && action.$type?.includes('ChannelingAction') &&
    action.actionOnTick?.actionData?.some(tick => tick.isEnable && tick.damageUnits?.some(unit =>
      unit.atkScale?.useBlackboardKey && unit.atkScale.blackboardKey === field)));
  const previousActions = actions.slice(0, actions.indexOf(channel));
  const [divide, ...otherWrites] = previousActions.filter(action => action.isEnable && action.key === field);
  const divisor = divide?.value2?.value;
  const maxTicks = channel?.maxCountPerTarget;
  const interval = channel?.triggerInterval;
  if (!divide?.$type?.includes('SimpleCalcBBAction') || divide.operation !== 'Divide' ||
      !divide.value1?.useBlackboardKey || divide.value1.blackboardKey !== field || divide.value2?.useBlackboardKey !== false ||
      otherWrites.length || otherChannels.length || !Number.isInteger(divisor) || divisor < 2 || divisor !== maxTicks ||
      !Number.isFinite(interval) || interval <= 0) {
    throw new Error('野棘丛生执行数据的单跳除数、命中上限或间隔无法确认。');
  }
  const totals = Object.fromEntries(skillRanks.map((rank, index) => [rank, sourceValues(skillPatches, source, index + 1)[field]]));
  if (!Object.values(totals).every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('野棘丛生缺少箭阵持续伤害的逐档原表倍率。');
  }
  const levels = Object.fromEntries(Object.entries(totals).map(([rank, total]) => [rank, total / divisor]));
  return { divisor, maxTicks, interval, totals, levels };
}

export function applyTyphoeaArrowfieldCorrection(archive, skillPatches, execution) {
  const { operator, skill, hit, legacyEffect, effect: id } = typhoeaArrowfield;
  const { maxTicks, interval, totals, levels } = readTyphoeaArrowfield(skillPatches, execution);
  const effect = {
    effectId: id, name: '野棘丛生·箭阵追加跳数', schemaVersion: 2, type: '', effectKind: 'extraHit',
    category: 'countable', valueMode: 'fixed', unit: 'multiplier', levelSourceSkill: 'E', levels, defaultForSkillId: skill,
    maxStacks: maxTicks - 1,
    description: `箭阵对单目标约每 ${Number(interval.toFixed(3))} 秒一跳，最多 ${maxTicks} 跳。连携含首跳，追加跳数可按实际命中调整。`,
    extraHitConfig: { key: id, damageType: 'nature', skillType: 'E', baseMultiplier: levels.M3,
      imbalanceValue: 0, cooldownSeconds: 0, trigger: 'skillCast', formulaMode: 'inherited' },
  };
  const draft = archive.storage.local[operatorLibrary][operator];
  delete draft.buffs.skill.effects[legacyEffect];
  draft.buffs.skill.effects[id] = effect;
  const initialTick = draft.skills[skill].hitMeta[hit];
  // Old cards used the full multiplier as their first line, including unversioned saves.
  initialTick.levels.L5 = Number(totals.L5.toFixed(7));
  initialTick.perHitLevels = levels;
}
