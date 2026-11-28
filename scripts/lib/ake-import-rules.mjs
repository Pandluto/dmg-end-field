export const levels = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'];
const attackElements = { 物理: 'physical', 寒冷: 'ice', 灼热: 'fire', 电磁: 'electric', 自然: 'nature' };

export function plainText(value) {
  return String(value ?? '').replace(/<[^>]+>/g, '').trim();
}

export function requiredText(text, reference, context) {
  const value = plainText(text(reference));
  if (!value) throw new Error('Missing localized name: ' + context);
  return value;
}

export function normalAttackElement(description, id) {
  const body = plainText(description).split(/下落攻击[：:]|处决攻击[：:]/, 1)[0];
  const matches = [...new Set(Array.from(body.matchAll(/造成(?:大量)?(物理|寒冷|灼热|电磁|自然)伤害/g), x => x[1]))];
  if (matches.length !== 1) throw new Error('Cannot determine normal attack element for ' + id);
  return attackElements[matches[0]];
}

export function displayRows(row, text, normal = false) {
  return (row.subDescDataList ?? []).map((item, index) => ({
    name: plainText(text(item.name)), percent: plainText(item.desc), index,
  })).filter(row => (normal ? /普攻.*倍率|伤害.*倍率/ : /伤害.*倍率/).test(row.name));
}

export function displayedMultiplier(description, context) {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*%$/.exec(plainText(description).replaceAll(',', ''));
  if (!match) throw new Error('Unsupported displayed damage multiplier ' + context + ': ' + description);
  return Number((Number(match[1]) / 100).toFixed(8));
}

export function formatSkillDescription(raw, values) {
  return plainText(raw).replace(/\{([^}:]+)(?::([^}]+))?\}/g, (match, key, format) => {
    if (!Number.isFinite(values[key])) return match;
    return format?.endsWith('%') ? Number((values[key] * 100).toFixed(4)) + '%' : String(values[key]);
  });
}

const directModifiers = {
  atk_up: ['atkPercentBoost', 'percent'], dmg_up: ['allDmgBonus', 'percent'],
  primary_attr_up: ['mainStatBoost', 'percent'], sub_attr_up: ['subStatBoost', 'percent'],
  phy_spell_up: ['sourceSkillBoost', 'flat'], physpell_up: ['sourceSkillBoost', 'flat'],
  ultimate_gain_up: ['ultimateChargeEfficiency', 'percent'], hp_up: ['hpPercent', 'percent'],
  hp_add: ['hp', 'flat'], flat_hp_up: ['hp', 'flat'],
  agi_up: ['agilityBoost', 'flat'], str_up: ['strengthBoost', 'flat'],
  wisd_up: ['intelligenceBoost', 'flat'], will_up: ['willBoost', 'flat'],
  cri_rate_up: ['critRateBoost', 'percent'], crit_rate_up: ['critRateBoost', 'percent'],
  crit_dmg_up: ['critDmgBonusBoost', 'percent'], heal_up: ['healingBonus', 'percent'],
};
const damagePrefixes = {
  phy: 'physicalDmgBonus', physical: 'physicalDmgBonus', fire: 'fireDmgBonus',
  cryst: 'iceDmgBonus', ice: 'iceDmgBonus', pulse: 'electricDmgBonus', electric: 'electricDmgBonus',
  nature: 'natureDmgBonus', natural: 'natureDmgBonus', spell: 'magicDmgBonus', magic: 'magicDmgBonus',
  normal_attack: 'normalAttackDmgBonus', normal_skill: 'skillDmgBonus', combo: 'chainSkillDmgBonus',
  ultimate: 'ultimateDmgBonus', dot: 'dotDmgBonus',
};
export function mappedModifier(key) {
  const canonical = key.replace(/\d+$/, '');
  const damage = /^(.*?)_dmg_up$/.exec(canonical)?.[1];
  return directModifiers[canonical] ?? (damagePrefixes[damage] ? [damagePrefixes[damage], 'percent'] : undefined);
}

export function inferredWeaponEffects(weaponId, values, rawDescription) {
  const slots = [];
  for (const key of Object.keys(values)) {
    if (/^(?:max_stack|stack_limit|duration|cooldown|cd|interval|trigger_interval|radius|threshold|hp_ratio)(?:_?\d+)?$/.test(key)) continue;
    const mapping = mappedModifier(key);
    if (!mapping) throw new Error('Unmapped third-skill blackboard key for weapon ' + weaponId + ': ' + key);
    const clause = rawDescription.split(/[。；\n]/).find(line => line.includes('{' + key)) || rawDescription;
    const stackKey = values.max_stack > 1 && /叠加|每层/.test(clause) ? 'max_stack' : undefined;
    const category = stackKey ? 'countable' : /时|后|期间|持续|若|如果|触发/.test(clause) ? 'condition' : 'passive';
    const condition = clause.split(/[，,]/)[0];
    slots.push([key, condition || key, mapping[0], category, mapping[1], stackKey]);
  }
  if (!slots.length) throw new Error('No mapped third-skill effects for weapon ' + weaponId);
  return slots;
}
