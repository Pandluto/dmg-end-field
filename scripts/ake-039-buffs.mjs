import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const libraryKey = 'def.operator-editor.library.v1';
const operatorIds = ['chr_0036_jsspsi', 'chr_0037_minghe', 'chr_0038_purrche', 'chr_0040_sweetpie'];
const levelKeys = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'];
const stats = { 3: 'Def', 39: 'Str', 42: 'Will', 54: 'NaturalDamageIncrease', 87: 'PhysicalAndSpellInflictionEnhance' };
const groups = ['talent', 'potential', 'skill'];

function readSource(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), (_key, value, context) => {
    if (typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source)) return context.source;
    return value;
  });
}

function number(raw) {
  if (!Number.isFinite(raw)) throw new Error(`缺少数字原字段：${raw}`);
  return Number(raw.toFixed(6));
}

const pct = ratio => `${number(ratio * 100)}%`;
const times = coefficient => `×${number(coefficient)}`;
const factor = (skill, value) => ({ field: 'multiplier', op: 'multiply', skill, value });
const field = (name, op, value, options = {}) => ({ field: name, op, value, ...options });
const adjustValue = (buffEffectId, op, value, options) => field('value', op, value, { buffEffectId, ...options });

function effectValues(effect) {
  const values = {};
  for (const rule of effect.dataList) {
    const bb = rule.skillBbModifier;
    if (bb?.bbKey) values[bb.bbKey] = number(bb.floatValue);
    const param = rule.skillParamModifier;
    if (param?.skillId && param.paramType === 1) values.costvalue = number(param.paramValue);
    if (param?.skillId && param.paramType === 2) values.coolDown = number(param.paramValue);
    const stat = stats[rule.attrModifier?.attrType];
    if (stat) values[stat] = number(rule.attrModifier.attrValue);
    for (const item of [...(rule.attachBuff?.blackboard ?? []), ...(rule.attachSkill?.blackboard ?? [])]) {
      values[item.key] = number(item.value);
    }
  }
  return values;
}

function renderEffect(source, values) {
  const expressions = { '1-costvalue': 1 - values.costvalue, 'crush_damage+1': 1 + values.crush_damage, '1+crush_damage': 1 + values.crush_damage };
  return source.replace(/<[/#@][^>]*>/g, '').replace(/\{([^:}]+):([^}]+)\}/g, (_match, key, format) => {
    const value = number(expressions[key] ?? values[key]);
    const digits = format.split('.')[1]?.replace('%', '').length ?? 0;
    return format.endsWith('%') ? (value * 100).toFixed(digits) + '%' : value.toFixed(digits);
  });
}

function sourceFor(id, tables) {
  const t = ref => tables.texts[String(ref?.id)] || ref?.text || '';
  const readEffect = (ref, name, stage) => {
    const raw = tables.effects[ref];
    const values = effectValues(raw);
    const description = renderEffect(t(raw.desc), values);
    if (!name || !description) throw new Error(`缺少原表名称或说明：${ref}`);
    return { name, stage, values, description, ref };
  };
  const talents = new Map();
  for (const node of Object.values(tables.growth[id].talentNodeMap)) {
    if (node.nodeType !== 4) continue;
    const entry = node.passiveSkillNodeInfo;
    if (entry.level > (talents.get(entry.index)?.level ?? 0)) talents.set(entry.index, entry);
  }
  const potential = tables.potentials[id].potentialUnlockBundle;
  assert.deepEqual(potential.map(entry => entry.level).sort(), [1, 2, 3, 4, 5]);
  return {
    talents: [...talents.values()].sort((a, b) => a.index - b.index).map(entry => readEffect(entry.talentEffectId, t(entry.name), entry.breakStage)),
    potentials: Object.fromEntries(potential.map(entry => [entry.level, readEffect(entry.potentialEffectId, t(entry.name), entry.level)])),
    skill(suffix, key) {
      const ref = `${id}_${suffix}`;
      const rows = tables.skills[ref].SkillPatchDataBundle;
      const levels = Object.fromEntries(levelKeys.map((name, index) => [name,
        number(rows.find(row => row.level === index + 1)?.blackboard.find(entry => entry.key === key)?.value)]));
      return { ref, key, levels, m3: levels.M3 };
    },
  };
}

function buildEditor(draft, audit) {
  draft.buffs = Object.fromEntries(groups.map(group => [group, { effects: {} }]));
  draft.mechanicNotes = {};
  draft.potentialModifiers = [];
  draft.manualPotentialBuffs = true;
  const existing = new Set();
  const record = (group, id, source, fields, item) => {
    if (existing.has(id)) throw new Error(`重复 Buff：${draft.id}.${id}`);
    if (!item.name || !item.description) throw new Error(`Buff 缺少名称或效果：${draft.id}.${id}`);
    existing.add(id);
    audit.push({ operator: draft.name, operatorId: draft.id, group, id, source, fields, ...item });
  };
  return {
    note(group, id, name, source, fields, description = source.description) {
      const item = { name, description };
      draft.mechanicNotes[group] ??= {};
      draft.mechanicNotes[group][id] = item;
      record(group, id, source.ref, fields, { ...item, kind: '说明' });
    },
    buff(group, id, name, type, value, unit, source, fields, options = {}) {
      const item = {
        schemaVersion: 2, effectKind: 'modifier', valueMode: 'fixed', effectId: id,
        name, type, value: number(value), unit, category: 'condition', description: source.description, ...options,
      };
      if (item.maxStacks !== undefined) item.category = 'countable';
      draft.buffs[group].effects[id] = item;
      record(group, id, source.ref, fields, item);
    },
  };
}

const talent = (entry, text, stage = entry.stage) => `天赋·${entry.name}${stage ? `·突破${stage}` : ''} ${text}`;
const expose = (skill, type) => ({ levelSourceSkill: type, levels: skill.levels });
const description = (skill, text) => ({ ...skill, description: text });
const manualMultiply = (coefficient, manualEffects, condition) => ({ multiplier: { coefficient }, manualEffects, condition });
const alternative = (group, priority = 0) => ({ alternativeGroup: group, alternativePriority: priority });
const scale = (source, factor) => ({ ...source, m3: number(source.m3 * factor),
  levels: Object.fromEntries(Object.entries(source.levels).map(([level, value]) => [level, number(value * factor)])) });

function sui({ buff, note }, { talents: [favor, inkSpirit], potentials: p, skill }) {
  note('talent', 'favor', talent(favor, `终结技后1号位连携冷却${favor.values.coolDown}秒`), favor, ['coolDown']);
  note('talent', 'ink-spirit', talent(inkSpirit, `墨魂消失时友方加速${pct(inkSpirit.values.ratio_speed)}`), inkSpirit, ['ratio_speed', 'duration_speedup']);
  buff('potential', 'potential-1-ink', `一潜·笔意记录比例+${pct(p[1].values.ink_damage_rate)}`, 'multiplierBonus', p[1].values.ink_damage_rate,
    'percent', p[1], ['ink_damage_rate'], { condition: '笔意结算', manualEffects: [field('inkRate', 'add', p[1].values.ink_damage_rate, { skill: 'skill-B-4' })] });
  buff('potential', 'potential-2-attack-base', `二潜·${p[2].name} 攻击力+${pct(p[2].values.potential2_base)}`, 'atkPercentBoost', p[2].values.potential2_base,
    'percent', p[2], ['potential2_base', 'potential2_duration'], { condition: '施放成竹在胸后10秒' });
  buff('potential', 'potential-2-attack-layers', `二潜·${p[2].name} 每层附着攻击力+${pct(p[2].values.potential2_enhance)}`, 'atkPercentBoost',
    p[2].values.potential2_enhance, 'percent', p[2], ['potential2_enhance', 'potential2_duration'], { maxStacks: 4, condition: '成竹在胸消耗或吸收附着后10秒' });
  const ultimate = p[3].values.atk_scale;
  const amp = p[3].values.enhance_final;
  buff('potential', 'potential-3-ultimate-multiplier', `三潜·终结技倍率${times(ultimate)}`, 'multiplierBonus', ultimate,
    'multiplier', p[3], ['atk_scale', 'atk_scale_2'], manualMultiply(ultimate, [factor('skill-Q-1', ultimate)], '施放谁都不许扫兴'));
  note('potential', 'potential-4-charge', `四潜·终结技能量-${pct(1 - p[4].values.costvalue)}`, p[4], ['skillParamModifier.costvalue']);
  const combo = p[5].values.atk_scale;
  buff('potential', 'potential-5-combo', `五潜·连携倍率${times(combo)}（视为额外${p[5].values.potential5}层附着）`, 'multiplierBonus', combo,
    'multiplier', p[5], ['atk_scale', 'atk_scale2', 'atk_scale2_1', 'atk_scale2_2', 'atk_scale2_3', 'potential5', 'coolDown'],
    manualMultiply(combo, [
      { field: 'multiplier', op: 'add', sourceSkill: 'skill-E-2', skill: 'skill-E-1', hitKey: 'hit1', skipWhenLegacyLayer: true },
      factor('skill-E-1', combo), adjustValue('sui-infliction-per-layer', 'multiply', combo),
    ], '施放成竹在胸'));
  const skillAmp = skill('ultimate_skill', 'enhance_final');
  const potentialAmp = scale(skillAmp, amp);
  const ampTime = skill('ultimate_skill', 'enhance_duration').m3;
  for (const [id, label, type] of [['ice', '寒冷', 'iceAmplify'], ['fire', '灼热', 'fireAmplify']]) {
    const alt = `sui-ultimate-${id}-amplify`;
    buff('skill', `ultimate-${id}-amp-m3`, `终结技·谁都不许扫兴 全队${label}增幅+${pct(skillAmp.m3)}`, type, skillAmp.m3, 'percent',
      description(skillAmp, `祀唤出墨龙后，全队获得${pct(skillAmp.m3)}${label}增幅，持续${ampTime}秒。`), ['enhance_final', 'enhance_duration'],
      { ...expose(skillAmp, 'Q'), ...alternative(alt), condition: '施放谁都不许扫兴后' });
    buff('skill', `ultimate-${id}-amp-p3`, `终结技·谁都不许扫兴（三潜） 全队${label}增幅+${pct(potentialAmp.m3)}`, type, potentialAmp.m3, 'percent',
      description({ ...potentialAmp, ref: `${potentialAmp.ref} / ${p[3].ref}` }, `祀唤出墨龙后，全队获得${pct(potentialAmp.m3)}${label}增幅，持续${ampTime}秒。`),
      ['enhance_final × 1.2', 'enhance_duration'], { ...expose(potentialAmp, 'Q'), ...alternative(alt, 3), condition: '祀达到三潜并施放谁都不许扫兴后' });
  }
  const layer = skill('combo_skill', 'atk_scale2_1');
  buff('skill', 'sui-infliction-per-layer', `连携·成竹在胸 每层附着倍率+${pct(layer.m3)}`, 'multiplierBonus', layer.m3, 'percent',
    description(layer, `成竹在胸每消耗或吸收1层附着，额外造成${pct(layer.m3)}的寒冷伤害倍率。`), [layer.key],
    { ...expose(layer, 'E'), maxStacks: 4, condition: '寒冷或灼热附着被消耗或吸收时发动连携' });
}

function minghe({ buff, note }, { talents: [thunder, arts], potentials: p, skill }) {
  const t = thunder.values;
  const a = arts.values;
  const base = t.atk_scale;
  const fifth = p[5].values;
  for (const [key, artsPerPoint, priority] of [['minghe-thunder', a.damage_up, 0], ['minghe-thunder-p5', number(a.damage_up * fifth.thunderdamage_multi), 5]]) {
    const source = { ...thunder, ref: `${thunder.ref} / ${arts.ref}${priority ? ' / ' + p[5].ref : ''}`,
      description: `${thunder.description}\n明河每点源石技艺额外提升${pct(artsPerPoint)}殷雷引爆伤害。引爆为独立电磁伤害，不获得普攻、战技、连携或终结技类别增伤。` };
    const name = `天赋·${thunder.name}${priority ? '（五潜）' : ''} 殷雷引爆每层${pct(base)}、每点源石技艺+${pct(artsPerPoint)}`;
    buff('talent', key, name, '', 0, 'percent', source,
      ['atk_scale', 'max_stack', 'duration', 'damage_up', ...(priority ? ['thunderdamage_multi'] : [])],
      { ...alternative('minghe-thunder', priority), effectKind: 'extraHit', maxStacks: t.max_stack,
        condition: `${priority ? '明河达到五潜，' : ''}目标有殷雷且受到猛击伤害`,
        extraHitConfig: { key, damageType: 'electric', skillType: '', baseMultiplier: base,
          imbalanceValue: 0, cooldownSeconds: 0, trigger: 'physicalAbnormal', mingheThunder: { artsPerPoint } } });
  }
  buff('talent', 'minghe-smash-boost-p0', talent(thunder, `猛击伤害${times(1 + t.crush_damage)}`, 0), 'multiplierBonus', 1 + t.crush_damage,
    'multiplier', thunder, ['crush_damage'], { ...alternative('minghe-smash'), ...manualMultiply(number(1 + t.crush_damage),
      [field('smashMultiplier', 'set', number(1 + t.crush_damage))], '处于殷雷状态的目标受到猛击伤害') });
  buff('talent', 'minghe-thunder-nearby', talent(thunder, `殷雷旁目标伤害${pct(t.other_damage_percent)}`, 0), 'multiplierBonus', t.other_damage_percent,
    'multiplier', thunder, ['other_damage_percent'], { ...alternative('minghe-thunder-nearby'), ...manualMultiply(t.other_damage_percent,
      [field('thunderNearbyFactor', 'set', t.other_damage_percent)], '殷雷引爆波及周围其他敌人') });
  buff('talent', 'bronze-thunder-source-skill', talent(arts, `奔霆后全队源石技艺+${a.yuanshi_add}`), 'sourceSkillBoost', a.yuanshi_add,
    'flat', arts, ['yuanshi_add', 'duration'], { condition: '施放战技奔霆后20秒' });
  const f = p[1].values;
  buff('potential', 'minghe-smash-boost-p1', `一潜·猛击伤害${times(1 + f.crush_damage)}（替代${times(1 + t.crush_damage)}）`, 'multiplierBonus', 1 + f.crush_damage,
    'multiplier', p[1], ['crush_damage'], { ...alternative('minghe-smash', 1), ...manualMultiply(number(1 + f.crush_damage),
      [field('smashMultiplier', 'set', number(1 + f.crush_damage))], '处于殷雷状态的目标受到猛击伤害') });
  buff('potential', 'minghe-thunder-nearby-p1', `一潜·殷雷旁目标伤害${pct(f.other_damage_percent)}（替代${pct(t.other_damage_percent)}）`, 'multiplierBonus', f.other_damage_percent,
    'multiplier', p[1], ['other_damage_percent'], { ...alternative('minghe-thunder-nearby', 1), ...manualMultiply(f.other_damage_percent,
      [field('thunderNearbyFactor', 'set', f.other_damage_percent)], '殷雷引爆波及周围其他敌人') });
  buff('potential', 'potential-2-willBoost', `二潜·意志+${p[2].values.Will}`, 'willBoost', p[2].values.Will, 'flat', p[2], ['attrType=42'], { condition: '明河自身获得意志提升' });
  const artsBonus = p[2].values.PhysicalAndSpellInflictionEnhance;
  buff('potential', 'potential-2-sourceSkillBoost', `二潜·源石技艺+${artsBonus}`, 'sourceSkillBoost', artsBonus,
    'flat', p[2], ['attrType=87'], { condition: '明河自身获得源石技艺提升' });
  const flow = p[3].values;
  buff('potential', 'potential-3-electric', `三潜·${p[3].name} 每层电磁伤害+${pct(flow.potential_adddamage)}`, 'electricDmgBonus', flow.potential_adddamage,
    'percent', p[3], ['potential_adddamage', 'potential_maxstack', 'potential_duration'], { maxStacks: flow.potential_maxstack, condition: '奔霆每消耗1层电磁附着时触发' });
  note('potential', 'potential-4-charge', `四潜·终结技能量-${pct(1 - p[4].values.costvalue)}`, p[4], ['skillParamModifier.costvalue']);
  buff('potential', 'potential-5-source-arts', `五潜·霆曦宴夜全队源石技艺+${fifth.extra_yuanshi_add}`, 'sourceSkillBoost', fifth.extra_yuanshi_add,
    'flat', p[5], ['extra_yuanshi_add'], { condition: '施放奔霆后生效', manualEffects: [adjustValue('bronze-thunder-source-skill', 'add', fifth.extra_yuanshi_add)] });
  const ref = skill('normalskill_2', 'atk_scale');
  note('skill', 'minghe-conductive', '战技·奔霆 特殊导电1～4级，全伤害易伤', ref, ['掣电横天', '电磁附着层数'],
    '奔霆强制施加导电。每消耗1层电磁附着，导电提升1级，至多4级。明河施加的导电同时提高受到的物理和法术伤害。');
}

function purrche({ buff, note }, { talents: [apology, spokesperson], potentials: p, skill }) {
  const a = apology.values;
  const r = spokesperson.values;
  note('talent', 'first-block', talent(apology, `首次格挡终结技能量+${a.talent_1_usp}、特殊赠礼概率+${pct(a.talent1_prob_up)}（最多${a.talent_1_stack}层）`),
    apology, ['talent_1_usp', 'talent1_prob_up', 'talent_1_stack']);
  buff('talent', 'spokesperson-guard', talent(spokesperson, `满血干员下次受伤-${pct(r.dmg_down)}（冷却${r.cd}秒）`), 'damageReduction', r.dmg_down,
    'percent', spokesperson, ['dmg_down', 'cd'], { condition: '噗切娜在场，队友生命值已满' });
  note('potential', 'potential-1-gift-probability', `一潜·特殊赠礼概率${times(p[1].values.prob)}`, p[1], ['prob']);
  buff('potential', 'potential-2-willBoost', `二潜·意志+${p[2].values.Will}`, 'willBoost', p[2].values.Will, 'flat', p[2], ['attrType=42'],
    { condition: '噗切娜自身获得意志提升' });
  note('potential', 'potential-2-defense', `二潜·防御+${p[2].values.Def}`, p[2], ['attrType=3']);
  const bomb = p[3].values.atk_scale_boom;
  buff('potential', 'potential-3-combo-bomb', `三潜·连携炸弹倍率${times(bomb)}`, 'multiplierBonus', bomb, 'multiplier', p[3], ['atk_scale_boom'],
    manualMultiply(bomb, [factor('skill-E-1', bomb)], '连携礼盒开出炸弹'));
  note('potential', 'potential-4-charge', `四潜·终结技能量-${pct(1 - p[4].values.costvalue)}`, p[4], ['skillParamModifier.costvalue']);
  const giftFactor = p[5].values.atk_scale_ult;
  buff('potential', 'potential-5-gift-multiplier', `五潜·特殊赠礼倍率${times(giftFactor)}`, 'multiplierBonus', giftFactor,
    'multiplier', p[5], ['atk_scale_ult'], manualMultiply(giftFactor,
      [field('extraHitMultiplier', 'multiply', giftFactor, { buffEffectId: 'purrche-ultimate-special-gift' })], '终结技礼盒开出代言人的特殊赠礼'));

  const guard = [1, 2, 3, 4].map(stage => skill('normal_skill', `dmg_taken_down_${stage}`));
  note('skill', 'shield-guard', `战技·我没有睡着！ 立盾庇护${guard.map(entry => pct(entry.m3)).join('／')}`, guard[0],
    guard.map(entry => entry.key), `立盾时，自身与周围友方获得庇护。随格挡次数增加，受到的伤害依次降低${guard.map(entry => pct(entry.m3)).join('、')}。`);
  const vulnerability = skill('ultimate_skill', 'rate_vul');
  const potentialVulnerability = scale(vulnerability, p[5].values.rate_vul);
  const duration = skill('ultimate_skill', 'duration_vul').m3;
  const alt = 'purrche-special-gift-vulnerability';
  buff('skill', 'special-gift-vulnerability-m3', `终结技·特殊赠礼 法术脆弱+${pct(vulnerability.m3)}`, 'magicVulnerability', vulnerability.m3,
    'percent', description(vulnerability, `开出代言人的特殊赠礼后，对目标施加${pct(vulnerability.m3)}法术脆弱，持续${duration}秒。`),
    ['rate_vul', 'duration_vul'], { ...expose(vulnerability, 'Q'), ...alternative(alt), condition: `终结技开出特殊赠礼后${duration}秒` });
  buff('skill', 'special-gift-vulnerability-p5', `终结技·特殊赠礼（五潜） 法术脆弱+${pct(potentialVulnerability.m3)}`, 'magicVulnerability', potentialVulnerability.m3,
    'percent', description({ ...potentialVulnerability, ref: `${potentialVulnerability.ref} / ${p[5].ref}` },
      `噗切娜达到五潜后，开出代言人的特殊赠礼时，对目标施加${pct(potentialVulnerability.m3)}法术脆弱，持续${duration}秒。`),
    ['rate_vul × 1.2', 'duration_vul'], { ...expose(potentialVulnerability, 'Q'), ...alternative(alt, 5),
      condition: `噗切娜达到五潜，终结技开出特殊赠礼后${duration}秒` });
  const probability = skill('ultimate_skill', 'prob');
  note('skill', 'special-gift-probability', `终结技·特殊赠礼 基础概率${pct(probability.m3)}`, probability,
    ['prob'], `不许干坏事！开出代言人的特殊赠礼的基础概率为${pct(probability.m3)}。`);

  for (const [suffix, name, key, maxStacks, poise] of [
    ['bomb', '炸弹', 'atk_scale', 3, 'poise_1'],
    ['craft', '手工作业', 'display_atk_scale_blackhole', 3, undefined],
    ['special-gift', '特殊赠礼', 'atk_scale_ult', undefined, 'poise_2'],
  ]) {
    const source = skill('ultimate_skill', key);
    const effectId = `purrche-ultimate-${suffix}`;
    const imbalance = poise ? skill('ultimate_skill', poise).m3 : 0;
    const damage = source.m3;
    buff('skill', effectId, `终结技·不许干坏事！ ${name} ${pct(damage)}`, '', 0, 'percent',
      description(source, `不许干坏事！开出${name}时，造成${pct(damage)}倍率的物理伤害${imbalance ? `和${imbalance}点失衡值` : ''}。`),
      [key, ...(poise ? [poise] : [])], { condition: `不许干坏事！开出${name}`, effectKind: 'extraHit',
        ...(maxStacks && { maxStacks }),
        extraHitConfig: { key: effectId, damageType: 'physical', skillType: 'Q', baseMultiplier: damage,
          imbalanceValue: imbalance, cooldownSeconds: 0, trigger: 'skillCast' } });
  }
}

function sweetpie({ buff, note }, { talents: [weaponReturn, pancake], potentials: p, skill }) {
  const w = weaponReturn.values;
  const p1 = p[1].values;
  const improvedValue = number(w.atk_up + p1.atk_up);
  const improvedDuration = w.duration + p1.duration;
  const alt = 'sweetpie-weapon-return';
  buff('talent', 'weapon-return', talent(weaponReturn, `每层法术伤害+${pct(w.atk_up)}、自然伤害额外+${pct(w.atk_up)}（最多${w.stack}层）`),
    'magicDmgBonus', w.atk_up, 'percent', weaponReturn, ['atk_up', 'duration', 'stack'],
    { ...alternative(alt), maxStacks: w.stack, additionalDamageBonusElement: 'nature', condition: `小刻收回武器后的${w.duration}秒` });
  buff('talent', 'weapon-return-p1', `天赋·${weaponReturn.name}·突破${weaponReturn.stage}（一潜） 每层法术伤害+${pct(improvedValue)}、自然伤害额外+${pct(improvedValue)}（最多${w.stack}层）`,
    'magicDmgBonus', improvedValue, 'percent',
    { ...weaponReturn, ref: `${weaponReturn.ref} / ${p[1].ref}`,
      description: `小刻达到一潜后，每次收回武器时获得1层热切天性。全队造成的法术伤害每层+${pct(improvedValue)}，自然伤害每层额外+${pct(improvedValue)}，持续${improvedDuration}秒，最多叠加${w.stack}层。` },
    ['atk_up：0.015 + 0.02', 'duration：15 + 10', 'stack'],
    { ...alternative(alt, 1), maxStacks: w.stack, additionalDamageBonusElement: 'nature', condition: `小刻达到一潜并收回武器后的${improvedDuration}秒` });
  note('talent', 'pancake-drop', talent(pancake, `失衡掉落野餐蜜饼（冷却${pancake.values.cd}秒）`), pancake, ['cd']);
  note('potential', 'potential-1-weapon-return-info', `一潜·入战获得1层热切天性、无底武器库延长${p1.duration}秒`, p[1], ['初始热切天性', 'duration']);
  buff('potential', 'potential-2-strengthBoost', `二潜·力量+${p[2].values.Str}`, 'strengthBoost', p[2].values.Str, 'flat', p[2], ['attrType=39'],
    { condition: '小刻自身获得力量提升' });
  const nature = p[2].values.NaturalDamageIncrease;
  buff('potential', 'potential-2-natureDmgBonus', `二潜·自然伤害+${pct(nature)}`, 'natureDmgBonus', nature, 'percent', p[2], ['attrType=54'],
    { condition: '小刻造成自然伤害' });
  const fervor = p[3].values.atk_scale_per_weapon;
  const ultimate = p[3].values.atk_scale;
  buff('potential', 'potential-3-fervor-multiplier', `三潜·每层热切天性倍率${times(fervor)}`, 'multiplierBonus', fervor, 'multiplier', p[3], ['atk_scale_per_weapon'],
    manualMultiply(fervor, [adjustValue('sweetpie-fervor-per-layer', 'multiply', fervor)], '战技消耗热切天性'));
  buff('potential', 'potential-3-ultimate-multiplier', `三潜·终结技倍率${times(ultimate)}`, 'multiplierBonus', ultimate, 'multiplier', p[3], ['atk_scale', 'atk_scale_2', 'atk_scale_3'],
    manualMultiply(ultimate, [factor('skill-Q-1', ultimate)], '施放“超甜蜜复合重锤！”'));
  note('potential', 'potential-4-charge', `四潜·终结技能量-${pct(1 - p[4].values.costvalue)}`, p[4], ['skillParamModifier.costvalue']);
  const combo = p[5].values.atk_scale;
  buff('potential', 'potential-5-combo-multiplier', `五潜·连携倍率${times(combo)}`, 'multiplierBonus', combo, 'multiplier', p[5], ['atk_scale', 'coolDown', 'atb'],
    manualMultiply(combo, [factor('skill-E-1', combo)], '施放“很快地砸”'));

  const stack = skill('normal_skill', 'atk_scale_per_weapon');
  const burn = skill('normal_skill', 'duration_burning');
  buff('skill', 'sweetpie-fervor-per-layer', `战技·很重地打 每层热切天性倍率+${pct(stack.m3)}`, 'multiplierBonus', stack.m3, 'percent',
    description(stack, `“很重地打”每消耗1层热切天性，额外造成${pct(stack.m3)}倍率的自然伤害。热切天性大于3层时视为3层。`),
    ['atk_scale_per_weapon'], { ...expose(stack, 'B'), maxStacks: 3, condition: '施放战技并消耗热切天性' });
  buff('skill', 'sweetpie-forced-combustion', `战技·很重地打 强制燃烧${burn.m3}秒`, '', 0, 'flat',
    description(burn, `“很重地打”消耗3层热切天性时，对敌人强制施加${burn.m3}秒燃烧。`),
    ['duration_burning'], { condition: '施放战技并消耗3层热切天性', effectKind: 'extraHit',
      extraHitConfig: { key: 'forced-combustion', damageType: 'fire', skillType: 'B', baseMultiplier: 0,
        imbalanceValue: 0, cooldownSeconds: 0, trigger: 'forcedCombustion', durationSeconds: burn.m3 } });
}

export function applyAke039OperatorBuffs(archive, sourceDirectory, selectedIds = operatorIds) {
  const table = name => readSource(path.join(sourceDirectory, name + '.json'));
  const sourceVersion = table('manifest').latest;
  const tables = { growth: table('CharGrowthTable'), potentials: table('CharacterPotentialTable'), effects: table('PotentialTalentEffectTable'),
    skills: table('SkillPatchTable'), texts: table('I18nTextTable_CN') };
  const library = archive.storage?.local?.[libraryKey];
  if (archive.type !== 'def.localdata.archive.v1' || !library) throw new Error('无效的 Share Data 干员库');
  const entries = [];
  for (const [index, update] of [sui, minghe, purrche, sweetpie].entries()) {
    const id = operatorIds[index];
    if (!selectedIds.includes(id)) continue;
    const draft = library[id];
    if (!draft) throw new Error(`正式 Share Data 缺少待更新干员：${id}`);
    update(buildEditor(draft, entries), sourceFor(id, tables));
  }
  return { sourceVersion, entries };
}

function main() {
  const [sourceDirectory, baselinePath, outputDirectory] = process.argv.slice(2);
  if (!sourceDirectory || !baselinePath || !outputDirectory) {
    throw new Error('Usage: node scripts/ake-039-buffs.mjs <AKEData tables> <published ShareData JSON> <output directory>');
  }
  const archive = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const audit = applyAke039OperatorBuffs(archive, sourceDirectory);
  const shareData = JSON.stringify(archive, null, 2) + '\n';
  const sha256 = createHash('sha256').update(shareData).digest('hex');
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, 'share-data-ake-039.json'), shareData);
  fs.writeFileSync(path.join(outputDirectory, 'buff-audit.json'), JSON.stringify({ sha256, ...audit }, null, 2) + '\n');
  console.log(JSON.stringify({ sha256, sourceVersion: audit.sourceVersion, rows: audit.entries.length,
    counts: Object.fromEntries(operatorIds.map(id => [id, Object.fromEntries(groups.map(group => [group,
      audit.entries.filter(item => item.operatorId === id && item.group === group).length]))])) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
