const attributes = {
  3: ['Def', '防御'],
  39: ['Str', '力量', 'strengthBoost', 'flat'],
  40: ['Agi', '敏捷', 'agilityBoost', 'flat'],
  41: ['Wisd', '智识', 'intelligenceBoost', 'flat'],
  42: ['Will', '意志', 'willBoost', 'flat'],
  54: ['NaturalDamageIncrease', '自然伤害', 'natureDmgBonus', 'percent'],
  87: ['PhysicalAndSpellInflictionEnhance', '源石技艺', 'sourceSkillBoost', 'flat'],
};

function cleanNumber(value) {
  if (!Number.isFinite(value)) throw new Error('Missing audited operator Buff value: ' + value);
  return Number(value.toFixed(6));
}

function effectValues(effect) {
  const values = {};
  for (const rule of effect.dataList) {
    const bb = rule.skillBbModifier;
    if (bb?.bbKey) values[bb.bbKey] = cleanNumber(bb.floatValue);
    const param = rule.skillParamModifier;
    if (param?.skillId && param.paramType === 1) values.costvalue = cleanNumber(param.paramValue);
    if (param?.skillId && param.paramType === 2) values.coolDown = cleanNumber(param.paramValue);
    const attribute = attributes[rule.attrModifier?.attrType];
    if (attribute) values[attribute[0]] = cleanNumber(rule.attrModifier.attrValue);
    for (const item of [...(rule.attachBuff?.blackboard || []), ...(rule.attachSkill?.blackboard || [])]) {
      values[item.key] = cleanNumber(item.value);
    }
  }
  return values;
}

function renderDescription(raw, values) {
  const expressions = {
    '1-costvalue': 1 - values.costvalue,
    'crush_damage+1': values.crush_damage + 1,
    '1+crush_damage': 1 + values.crush_damage,
  };
  return raw.replace(/<[/#@][^>]*>/g, '').replace(/\{([^:}]+):([^}]+)\}/g, (_match, key, format) => {
    const value = expressions[key] ?? values[key];
    if (!Number.isFinite(value)) throw new Error('Missing source placeholder for operator Buff: ' + key);
    const digits = format.split('.')[1]?.replace('%', '').length ?? 0;
    return format.endsWith('%') ? (value * 100).toFixed(digits) + '%' : value.toFixed(digits);
  });
}

export function addOperatorBuffs(draft, { growth, potential, effects, text, skillRows }) {
  const { id } = draft;
  function skillValue(suffix, key) {
    const row = skillRows(id + '_' + suffix).at(-1);
    return cleanNumber(row.blackboard.find((item) => item.key === key)?.value);
  }
  function buff(group, key, name, type, details, values = {}) {
    const collection = draft.buffs[group].effects;
    if (collection[key]) throw new Error('Duplicate operator Buff ' + id + ' ' + key);
    collection[key] = {
      schemaVersion: 2, effectKind: 'modifier', valueMode: 'fixed', effectId: key,
      name, type, category: 'condition', description: details, ...values,
    };
  }
  function reference(group, key, name, description) {
    draft.mechanicNotes ??= {};
    draft.mechanicNotes[group] ??= {};
    draft.mechanicNotes[group][key] = { name, description };
  }
  function modifier(group, key, name, type, value, unit, description, maxStacks, category) {
    buff(group, key, name, type, description, {
      value: cleanNumber(value), unit, ...(maxStacks ? { category: 'countable', maxStacks } : { category: category ?? 'condition' }),
    });
  }
  const talents = Object.values(growth.talentNodeMap).filter((node) => node.nodeType === 4)
    .map((node) => node.passiveSkillNodeInfo).sort((a, b) => a.index - b.index || a.level - b.level);
  for (const node of talents) {
    const key = node.talentEffectId.slice(id.length + 1).replaceAll('_', '-');
    const effect = effects[node.talentEffectId];
    const values = effectValues(effect);
    const name = text(node.name) + (node.breakStage ? '·突破 ' + node.breakStage : '·初始');
    const description = renderDescription(text(effect.desc), values);
    reference('talent', key, name, description);
    if (id.endsWith('_minghe') && node.index === 1) {
      const effectKey = node.level === 2 ? 'bronze-thunder-source-skill' : key + '-source-skill';
      modifier('talent', effectKey, name + '·全队源石技艺', 'sourceSkillBoost', values.yuanshi_add,
        'flat', `施放奔霆时，全队获得源石技艺强度，持续 ${values.duration} 秒。只选当前天赋阶段。`);
    }
    if (id.endsWith('_sweetpie') && node.index === 0 && node.level > 1) {
      const effectKey = node.level === 3 ? 'weapon-return' : 'talent-1-2-weapon-return';
      const duration = `每次收回武器后全队获得法术增伤和同额的自然增伤，持续 ${values.duration} 秒，最多 ${values.stack} 层。一潜每项每层再加 2%，持续时间延长至 25 秒。只选当前天赋阶段。`;
      modifier('talent', effectKey, name, 'magicDmgBonus', values.atk_up, 'percent', duration, values.stack);
    }
  }
  const attributeNodes = Object.values(growth.talentNodeMap).filter((node) => node.nodeType === 3)
    .map((node) => node.attributeNodeInfo).sort((a, b) => a.breakStage - b.breakStage);
  for (const node of attributeNodes) {
    for (const effect of node.attributeModifiers) {
      const attribute = attributes[effect.attrType];
      if (!attribute?.[2]) throw new Error('Unsupported breakthrough attribute for ' + id);
      const [, label, type, unit] = attribute;
      modifier('talent', `breakthrough-${node.breakStage}-${type}`, `突破 ${node.breakStage}·${label}`, type,
        effect.attrValue, unit, '解锁该突破节点后获得。各已解锁节点可以累计，基础属性表保留原始值。');
    }
  }

  if (potential.potentialUnlockBundle.length !== 5) throw new Error('Incomplete potentials for ' + id);
  for (const { level, name: sourceName, potentialEffectId } of potential.potentialUnlockBundle) {
    const key = 'potential-' + level;
    const name = ['一', '二', '三', '四', '五'][level - 1] + '潜·' + text(sourceName);
    const effect = effects[potentialEffectId];
    const values = effectValues(effect);
    const description = renderDescription(text(effect.desc), values);
    reference('potential', key, name, description);
    for (const rule of effect.dataList) {
      const attribute = attributes[rule.attrModifier?.attrType];
      if (!attribute?.[2]) continue;
      const [field, label, type, unit] = attribute;
      modifier('potential', key + '-' + type, name + '·' + label, type, values[field], unit, description, undefined, 'passive');
    }
    if (id.endsWith('_minghe') && level === 3) {
      modifier('potential', key + '-electric', name + '·每层电磁伤害', 'electricDmgBonus', values.potential_adddamage,
        'percent', `施放奔霆时每消耗 1 层电磁附着，自身电磁伤害提高，单层持续 ${values.potential_duration} 秒。`, values.potential_maxstack);
    }
    if (id.endsWith('_jsspsi') && level === 2) {
      const duration = `施放成竹在胸时生效 ${values.potential2_duration} 秒，不与上一轮同效果叠加。`;
      modifier('potential', key + '-attack-base', name + '·基础攻击', 'atkPercentBoost', values.potential2_base, 'percent', duration);
      modifier('potential', key + '-attack-layers', name + '·每层附着额外攻击', 'atkPercentBoost', values.potential2_enhance,
        'percent', duration + '按消耗或吸收的最高附着层数填写，实际附着最多 4 层。', 4);
    }
  }

  if (id.endsWith('_jsspsi')) {
    const description = `终结技后全队生效 ${skillValue('ultimate_skill', 'enhance_duration')} 秒。`;
    const base = skillValue('ultimate_skill', 'enhance_final');
    modifier('skill', 'ultimate-ice-amp-m3', '终结技 M3·寒冷增幅', 'iceAmplify', base, 'percent', description);
    modifier('skill', 'ultimate-fire-amp-m3', '终结技 M3·灼热增幅', 'fireAmplify', base, 'percent', description);
    modifier('skill', 'sui-infliction-per-layer', '成竹在胸·每层附着额外倍率', 'multiplierBonus',
      skillValue('combo_skill', 'atk_scale2_1'), 'percent',
      '挂在成竹在胸，按消耗或吸收的最高附着层数设置 Buff 层数，按技能等级加算。五潜的额外 1 层自动计入本次连携。旧排轴已有追加动作时沿用旧记录。', 4);
  }
  if (id.endsWith('_minghe')) {
    const firstTalent = effectValues(effects[id + '_talent_1_1']);
    const upgradedTalent = effectValues(effects[id + '_talent_1_2']);
    const secondTalent = effectValues(effects[id + '_talent_2_1']);
    const upgradedSecondTalent = effectValues(effects[id + '_talent_2_2']);
    const firstPotential = effectValues(effects[id + '_potential_1']);
    const fifthPotential = effectValues(effects[id + '_potential_5']);

    reference('skill', 'minghe-conductive', '特殊导电',
      '在受影响动作的异常状态快照选择导电、特殊、实际等级 1–4。奔霆消耗电磁附着时，等级从 1 起算，每消耗 1 层加 1，最高 4 级。');

    function thunder(stage, talent, artsPerPoint, potential, nearbyFactor) {
      const nearby = nearbyFactor !== undefined;
      const key = `minghe-thunder-stage${stage}-${nearby ? 'nearby' : 'main'}-p${potential}`;
      const name = `殷雷引爆·突破 ${stage}·${nearby ? '旁目标' : '主目标'}${potential ? '·' + potential + ' 潜' : '·基础'}`;
      const factor = nearby ? `，旁目标倍率另乘 ${Math.round(nearbyFactor * 100)}%` : '';
      const details = `手动挂到发生猛击的动作。每层按明河攻击力的 ${Math.round(talent.atk_scale * 100)}% 结算电磁伤害，最多 ${talent.max_stack} 层。明河每点源石技艺额外提高 ${cleanNumber(artsPerPoint * 100)}%${factor}。按实际情况选择目标与层数。`;
      buff(potential ? 'potential' : 'talent', key, name, '', details, {
        effectKind: 'extraHit', category: 'countable', maxStacks: talent.max_stack,
        extraHitConfig: {
          key, skillType: '', damageType: 'electric', baseMultiplier: talent.atk_scale,
          imbalanceValue: 0, cooldownSeconds: 0, trigger: 'physicalAbnormal',
          mingheThunder: { artsPerPoint: cleanNumber(artsPerPoint), ...(nearby && { nearbyFactor }) },
        },
      });
    }
    for (const [stage, talent, artsPerPoint] of [
      [1, firstTalent, 0], [2, upgradedTalent, secondTalent.damage_up], [3, upgradedTalent, upgradedSecondTalent.damage_up],
    ]) {
      thunder(stage, talent, artsPerPoint, 0);
      thunder(stage, talent, artsPerPoint, 0, talent.other_damage_percent);
      thunder(stage, talent, artsPerPoint, 1, firstPotential.other_damage_percent);
      if (artsPerPoint > 0) {
        thunder(stage, talent, artsPerPoint * fifthPotential.thunderdamage_multi, 5);
        thunder(stage, talent, artsPerPoint * fifthPotential.thunderdamage_multi, 5, firstPotential.other_damage_percent);
      }
    }

    for (const [potential, bonus] of [[0, firstTalent.crush_damage], [1, firstPotential.crush_damage]]) {
      buff(potential ? 'potential' : 'talent', 'minghe-smash-boost-p' + potential,
        `殷雷·猛击增伤·${potential ? '一潜' : '基础'}`, 'multiplierBonus',
        '目标有殷雷，且本次实际发生猛击时手动选择。仅对所挂动作的猛击异常伤害生效，按实际潜能选一档。',
        { value: 0, unit: 'multiplier', multiplier: { coefficient: cleanNumber(1 + bonus) } });
    }
  }
  if (id.endsWith('_purrche')) {
    const guard = [1, 2, 3, 4].map((stage) => `${skillValue('normal_skill', 'dmg_taken_down_' + stage) * 100}%`).join('、');
    reference('skill', 'shield-guard', '我没有睡着！·立盾庇护', `对自身及周围友方的减伤依次为 ${guard}。`);
    modifier('skill', 'special-gift-vulnerability-m3', '特殊赠礼 M3·法术脆弱', 'magicFragile',
      skillValue('ultimate_skill', 'rate_vul'), 'percent', `终结技抽到特殊赠礼后对目标生效，持续 ${skillValue('ultimate_skill', 'duration_vul')} 秒。`);
    const probabilityFactor = effectValues(effects[id + '_potential_1']).prob;
    reference('skill', 'special-gift-probability', '特殊赠礼', `终结技抽中基础概率 ${skillValue('ultimate_skill', 'prob') * 100}%；一潜按 ×${probabilityFactor}，首次成功格挡也可提高概率。`);
    for (const [suffix, name, key, maxStacks, imbalanceValue] of [
      ['bomb', '炸弹', 'atk_scale', 3, skillValue('ultimate_skill', 'poise_1')],
      ['craft', '手工作业', 'display_atk_scale_blackhole', 3, 0],
      ['special-gift', '代言人的特殊赠礼', 'atk_scale_ult', undefined, skillValue('ultimate_skill', 'poise_2')],
    ]) {
      const effectId = 'purrche-ultimate-' + suffix;
      buff('skill', effectId, `不许干坏事！·${name}`, '', '只用于噗切娜终结技。炸弹和手工作业总数按实际三个普通礼盒填写；特殊赠礼按实际抽到的情况另选。', {
        effectKind: 'extraHit', ...(maxStacks && { category: 'countable', maxStacks }),
        extraHitConfig: { key: effectId, damageType: 'physical', skillType: 'Q',
          baseMultiplier: skillValue('ultimate_skill', key), imbalanceValue, cooldownSeconds: 0, trigger: 'physicalAbnormal' },
      });
    }
  }
  if (id.endsWith('_sweetpie')) {
    modifier('skill', 'sweetpie-fervor-per-layer', '“很重地打”·每层热切天性追加', 'multiplierBonus',
      skillValue('normal_skill', 'atk_scale_per_weapon'), 'percent', '挂在本次“很重地打”，按实际消耗的热切天性设置 Buff 层数。满 3 层时可另挂强制燃烧。', 3);
    const duration = skillValue('normal_skill', 'duration_burning');
    buff('skill', 'sweetpie-forced-combustion', '“很重地打”·强制燃烧', '', `热切天性消耗到 3 层时，按实际情况手动挂到本次战技，施加 ${duration} 秒燃烧。`, {
      effectKind: 'extraHit', extraHitConfig: { key: 'forced-combustion', damageType: 'fire', skillType: 'B',
        baseMultiplier: 0, imbalanceValue: 0, cooldownSeconds: 0, trigger: 'forcedCombustion', durationSeconds: duration },
    });
  }
}

export function addLegacyLayerBuffs(operators) {
  const draft = operators.luoxi;
  const value = draft?.skills['skill-E-3']?.hitMeta?.hit1?.levels?.M3;
  if (!Number.isFinite(value)) throw new Error('Missing Luoxi chain skill per-layer multiplier');
  const effectId = 'luoxi-infliction-per-layer';
  draft.buffs.skill.effects[effectId] = {
    schemaVersion: 2, effectKind: 'modifier', valueMode: 'fixed', effectId,
    name: '连携二段·每层附着额外倍率', type: 'multiplierBonus', category: 'countable',
    maxStacks: 4, unit: 'percent', value,
    description: '挂到洛茜连携第二段，按实际消耗的法术附着层数及当前连携等级加算。旧排轴已放追加动作时沿用旧记录。',
  };
}
