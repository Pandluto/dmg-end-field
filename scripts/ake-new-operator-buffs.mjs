import { levels, mappedModifier, plainText, requiredText } from './lib/ake-import-rules.mjs';

const attrs = {
  3: ['Def', '防御'], 39: ['Str', '力量', 'strengthBoost', 'flat'],
  40: ['Agi', '敏捷', 'agilityBoost', 'flat'], 41: ['Wisd', '智识', 'intelligenceBoost', 'flat'],
  42: ['Will', '意志', 'willBoost', 'flat'], 54: ['NaturalDamageIncrease', '自然伤害', 'natureDmgBonus', 'percent'],
  87: ['PhysicalAndSpellInflictionEnhance', '源石技艺强度', 'sourceSkillBoost', 'flat'],
};

function displayValue(value, unit) {
  return unit === 'percent' ? Number((value * 100).toFixed(5)) + '%' : String(value);
}

function descriptionWithValues(raw, values, missingValue) {
  return plainText(raw).replace(/\{([^:}]+)(?::([^}]+))?\}/g, (full, expression, format = '') => {
    const key = expression.trim();
    const value = Object.hasOwn(values, key) ? values[key] : sumExpression(key, values);
    if (!Number.isFinite(value)) {
      missingValue(key);
      return full;
    }
    const precision = format.split('.')[1]?.replace('%', '').length;
    const text = format.endsWith('%') ? value * 100 : value;
    return (precision === undefined ? String(Number(text.toFixed(6))) : text.toFixed(precision)) + (format.endsWith('%') ? '%' : '');
  });
}

function sumExpression(key, values) {
  const match = /^([\w.]+)\s*([+\-*/])\s*([\w.]+)$/.exec(key);
  if (!match) return undefined;
  const lhs = Object.hasOwn(values, match[1]) ? values[match[1]] : Number(match[1]);
  const rhs = Object.hasOwn(values, match[3]) ? values[match[3]] : Number(match[3]);
  switch (match[2]) {
    case '+': return lhs + rhs;
    case '-': return lhs - rhs;
    case '*': return lhs * rhs;
    case '/': return lhs / rhs;
  }
}

const valuesByKey = board => Object.fromEntries((board ?? []).map(({ key, value }) => [key, value]));

export function addOperatorBuffs(draft, { growth, potential, effects, text, skillRows, targetBindings, sourceSkills, recordReview }) {
  const rules = [];
  const buffBindings = [];
  const notes = draft.mechanicNotes ??= {};
  const note = (group, key, name, description) => (notes[group] ??= {})[key] = { name, description };
  const buff = (group, key, name, type, unit, value, description, extra = {}) => {
    if (!Number.isFinite(value)) throw new Error('Missing Buff value for ' + draft.id + ' ' + key);
    const entry = draft.buffs[group].effects;
    if (Object.hasOwn(entry, key)) throw new Error('Duplicate operator Buff ' + draft.id + ' ' + key);
    entry[key] = { schemaVersion: 2, effectKind: 'modifier', valueMode: 'fixed', effectId: key,
      name: name + '+' + displayValue(value, unit), type, unit, value: Number(value.toFixed(8)),
      category: 'condition', description, ...extra };
  };
  for (const { skillId, type } of sourceSkills) {
    if (type === 'A') continue;
    const ranks = skillRows(skillId);
    const first = ranks[0];
    const description = text(first.description);
    for (const { key } of first.blackboard) {
      const mapping = mappedModifier(key);
      if (!mapping || !description.includes('{' + key)) continue;
      const values = ranks.map(row => valuesByKey(row.blackboard)[key]);
      if (values.length !== 12 || values.some(value => !Number.isFinite(value))) {
        throw new Error('Missing twelve ranks for skill Buff ' + skillId + ' ' + key);
      }
      const localized = descriptionWithValues(description, valuesByKey(ranks.at(-1).blackboard), unknown => recordReview({
        kind: 'unresolvedSkillBuffText', ref: skillId, key: unknown,
      }));
      const label = plainText(text(first.skillName)) || plainText(text(first.subDescDataList?.find(row => text(row.name)?.includes(key))?.name)) || key;
      const levelValues = Object.fromEntries(ranks.map(row => [levels[row.level - 1], Number(valuesByKey(row.blackboard)[key].toFixed(8))]));
      const effectId = skillId + '-' + key;
      buff('skill', effectId, label + '·' + key, ...mapping, values.at(-1), localized, {
        levelSourceSkill: type, levels: levelValues,
      });
      buffBindings.push({ skillId, key, effectId });
    }
  }
  const talents = new Map();
  for (const node of Object.values(growth.talentNodeMap ?? {})) {
    if (node.nodeType !== 4) continue;
    const row = node.passiveSkillNodeInfo;
    if (row.level > (talents.get(row.index)?.level ?? 0)) talents.set(row.index, row);
  }
  const rows = [...talents.values()].map(row => ({
    group: 'talent', key: 'talent-' + row.index, ref: row.talentEffectId,
    name: '天赋·' + requiredText(text, row.name, row.talentEffectId) + (row.breakStage ? '·突破' + row.breakStage : ''),
  }));
  if (potential.potentialUnlockBundle?.length !== 5 || new Set(potential.potentialUnlockBundle.map(row => row.level)).size !== 5) {
    throw new Error('Incomplete potentials for ' + draft.id);
  }
  for (const row of potential.potentialUnlockBundle) {
    const prefix = ['一', '二', '三', '四', '五'][row.level - 1];
    if (!prefix) throw new Error('Invalid potential rank for ' + draft.id);
    const name = requiredText(text, row.name, row.potentialEffectId);
    rows.push({ group: 'potential', key: 'potential-' + row.level, rank: row.level, ref: row.potentialEffectId, name: prefix + '潜·' + name });
  }
  for (const row of rows) {
    const effect = effects[row.ref];
    if (!effect?.dataList) throw new Error('Missing PotentialTalentEffectTable effect ' + row.ref);
    const values = {};
    for (const entry of effect.dataList) {
      if (entry.skillBbModifier?.bbKey) values[entry.skillBbModifier.bbKey] = entry.skillBbModifier.floatValue;
      const param = entry.skillParamModifier;
      if (param?.skillId && param.paramType === 1) values.costvalue = param.paramValue;
      if (param?.skillId && param.paramType === 2) values.coolDown = param.paramValue;
      const attr = attrs[entry.attrModifier?.attrType];
      if (attr) values[attr[0]] = entry.attrModifier.attrValue;
      Object.assign(values, valuesByKey(entry.attachBuff?.blackboard), valuesByKey(entry.attachSkill?.blackboard));
    }
    const raw = text(effect.desc);
    const description = descriptionWithValues(raw, values, key => recordReview({ kind: 'unresolvedEffectText', ref: row.ref, key }));
    note(row.group, row.key, row.name, description);
    for (const [index, entry] of effect.dataList.entries()) {
      const attr = attrs[entry.attrModifier?.attrType];
      if (attr?.[2]) {
        buff(row.group, row.key + '-attr-' + index, row.name + '·' + attr[1], attr[2], attr[3], entry.attrModifier.attrValue, description);
      } else if (attr?.[0] === 'Def') {
        note(row.group, row.key + '-defense', row.name + '·防御+' + entry.attrModifier.attrValue, '自身防御提升。该属性不参与工作台的输出伤害。');
      }
      for (const attached of [entry.attachBuff, entry.attachSkill]) {
        for (const [key, value] of Object.entries(valuesByKey(attached?.blackboard))) {
          const mapping = mappedModifier(key);
          if (!mapping || !raw.includes('{' + key)) continue;
          const cap = values.max_stack ?? values.stack;
          const repeating = Number.isSafeInteger(cap) && cap > 1 && /每层|叠加/.test(description);
          buff(row.group, row.key + '-' + index + '-' + key, row.name + '·' + key, ...mapping, value, description,
            repeating ? { category:'countable', maxStacks:cap } : {});
        }
      }
      const patch = entry.skillBbModifier;
      if (!row.rank || !patch?.skillId || !patch.bbKey) continue;
      if (!/^(?:atk_scale|display_|rate_)/.test(patch.bbKey) && !mappedModifier(patch.bbKey)) continue;
      const op = { 1: 'add', 2: 'multiply' }[patch.modifyType];
      const hits = targetBindings.filter(binding => binding.skillId === patch.skillId && binding.keys.includes(patch.bbKey));
      const buffs = buffBindings.filter(binding => binding.skillId === patch.skillId && binding.key === patch.bbKey);
      if (!op || !Number.isFinite(patch.floatValue) || hits.length + buffs.length !== 1 || hits[0]?.keys.length > 1) {
        recordReview({ kind: 'unmappedPotentialModifier', ref: row.ref, skillId: patch.skillId, key: patch.bbKey, modifyType: patch.modifyType });
        continue;
      }
      const target = hits.length
        ? { skill: hits[0].skill, hitKey: hits[0].hitKey, field: 'multiplier' }
        : { buffEffectId: buffs[0].effectId, field: 'value' };
      rules.push({ potential: row.rank, ...target, op, value: Number(patch.floatValue.toFixed(6)) });
    }
  }
  if (rules.length) draft.potentialModifiers = rules;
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
