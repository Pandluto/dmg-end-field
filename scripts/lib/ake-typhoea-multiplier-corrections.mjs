import { skillRanks, sourceValues } from './ake-workbench-effect-audit.mjs';

const operatorLibrary = 'def.operator-editor.library.v1';
const airborneSkills = ['skill-A-2', 'skill-A-5', 'skill-A-6'];
export const typhoeaArrowfieldEffectId = 'tifuluosi-arrowfield-additional-ticks';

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

export function applyTyphoeaArrowfieldCorrection(archive, skillPatches, execution) {
  const channel = execution.actionGroupData.timelineActions.flatMap(group => group._sequenceActionData?.actionData ?? [])
    .find(action => action.isEnable && action.$type?.includes('ChannelingAction') &&
      action.actionOnTick?.actionData?.some(tick => tick.isEnable && tick.damageUnits?.some(unit =>
        unit.atkScale?.blackboardKey === 'atk_scale_persistent')));
  if (!Number.isInteger(channel?.maxCountPerTarget) || channel.maxCountPerTarget < 2) {
    throw new Error('野棘丛生缺少箭阵持续伤害的单目标命中上限。');
  }
  const levels = Object.fromEntries(skillRanks.map((rank, index) => [rank,
    sourceValues(skillPatches, 'chr_0034_typhoea_combo_skill', index + 1).atk_scale_persistent]));
  if (!Object.values(levels).every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('野棘丛生缺少箭阵持续伤害的逐档原表倍率。');
  }
  const id = typhoeaArrowfieldEffectId;
  const effect = {
    effectId: id, name: '野棘丛生·箭阵追加跳数', schemaVersion: 2, type: '', effectKind: 'extraHit',
    category: 'countable', valueMode: 'fixed', unit: 'multiplier', levelSourceSkill: 'E', levels,
    maxStacks: channel.maxCountPerTarget - 1,
    description: '箭阵对单目标每秒约命中三次，最多十八次。野棘丛生已有首跳，这个效果只计之后实际命中的跳数。',
    extraHitConfig: { key: id, damageType: 'nature', skillType: 'E', baseMultiplier: levels.M3,
      imbalanceValue: 0, cooldownSeconds: 0, trigger: 'skillCast', formulaMode: 'inherited' },
  };
  const operator = archive.storage.local[operatorLibrary].tifeng;
  operator.buffs.skill.effects[id] = effect;
  operator.skills['skill-E-1'].hitMeta.hit2.levels.L5 = Number(levels.L5.toFixed(7));
}
