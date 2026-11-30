// The keys under buttons are stable workbench effect IDs. Each value is a sum
// of AKE blackboard fields, with one coefficient per field.
const direct = key => ({ [key]: 1 });
const variants = (start, counts, base, per, factor = 1) => Object.fromEntries(
  counts.map((count, index) => [`effect${start + index}`, { [base]: factor, [per]: count * factor }]),
);

export const weaponEffectMappings = {
  hanyeyouying: {
    source: 'sk_wpn_funnel_0019',
    buttons: {
      'hanyeyouying-passive-magic': direct('spell_dmg_up'),
      'hanyeyouying-post-skill-source-skill': direct('phy_spell_up'),
      'hanyeyouying-wind-magic': direct('spell_dmg_up2'),
    },
    stackCaps: { 'hanyeyouying-wind-magic': 'spell_dmg_max_stack' },
    descriptions: { wind_grant: '身形如风库存只决定可触发次数。手挂法伤另有独立档值与叠层上限。' },
  },
  huangjinshidai: {
    source: 'sk_wpn_lance_0016',
    buttons: { effect1: direct('pulse_dmg_up'), effect2: direct('heal_up'), effect3: direct('spell_dmg_up') },
  },
  wpn_claym_0006: {
    source: 'sk_wpn_claym_0006', buttons: { effect1: direct('heal_up') },
    descriptions: { heal_will_add: '庇护治疗固定量。', heal_will_mult: '庇护治疗的意志系数。' },
  },
  wpn_claym_0007: {
    source: 'sk_wpn_claym_0007', buttons: {},
    descriptions: { shield_up: '护盾效果。', hp_ratio: '按最大生命值生成护盾。' },
  },
  wpn_claym_0008: {
    source: 'sk_wpn_claym_0008', buttons: { effect1: direct('atk_up'), effect2: { atk_up: 2 } },
    descriptions: { poise_up: '重击增加失衡值。' },
  },
  wpn_claym_0015: {
    source: 'sk_wpn_claym_0015', buttons: { effect1: direct('second_attr_up') },
    descriptions: { def_up: '佩戴者防御。' },
  },
  wpn_claym_0017: {
    source: 'sk_wpn_claym_0017',
    buttons: {
      effect1: direct('phy_dmg_up'), effect2: direct('phy_spell_up'),
      ...variants(3, [1, 2, 3, 4], 'phy_dmg_up2', 'atk_up_mult'),
    },
  },
  wpn_funnel_0006: {
    source: 'sk_wpn_funnel_0006',
    buttons: { effect1: direct('atk_up'), ...variants(2, [0, 1, 2, 3], 'spell_dmg_up', 'spell_dmg_up2') },
  },
  wpn_funnel_0011: {
    source: 'sk_wpn_funnel_0011',
    buttons: { effect1: direct('nature_dmg_up'), ...variants(2, [1, 2, 3], 'spell_dmg_up', 'spell_dmg_up2') },
  },
  wpn_funnel_0012: {
    source: 'sk_wpn_funnel_0012', buttons: { effect1: direct('all_attr_up') },
    descriptions: { hp_will_add: '治疗固定量。', hp_will_mult: '治疗的意志系数。' },
  },
  wpn_sword_0013: {
    source: 'sk_wpn_sword_0013',
    buttons: {
      effect1: direct('atk_up'),
      ...variants(2, [1, 2, 3, 4], 'atk_up_add', 'atk_up_mult'),
      ...variants(6, [1, 2, 3, 4], 'atk_up_add', 'atk_up_mult', 0.5),
    },
  },
  wpn_sword_0022: {
    source: 'sk_wpn_sword_0022',
    buttons: {
      effect1: direct('atk_up'), effect2: direct('dmg_up'), effect3: direct('dmg_up'),
      effect34: { dmg_up: 'max_stack', dmg_up2: 1 }, effect35: { dmg_up: 'max_stack', dmg_up2: 1 },
    },
    stackCaps: { effect2: 'max_stack', effect3: 'max_stack' },
  },
  wpn_claym_0018: {
    source: 'sk_wpn_claym_0018',
    buttons: { atk_up: direct('atk_up'), combo_dmg_up: direct('combo_dmg_up'), dmg_taken_up: direct('dmg_taken_up') },
    types: { dmg_taken_up: 'allFragile' },
  },
  wpn_sword_0026: {
    source: 'sk_wpn_sword_0026',
    buttons: { dmg_up: direct('dmg_up'), phy_spell_up: direct('phy_spell_up') },
    descriptions: { def_up: '憧憬防御。' },
  },
};

export const fixedGearEffectMappings = {
  'gear-set-jiu-feng': {
    field: '攻击力', button: 'effect1', source: 'passive_equipsuit_crush_fracture', key: 'atk_up',
    type: 'atkPercentBoost', category: 'condition',
  },
};

export const gearDescriptionEffects = {
  'gear-set-dian-jian': { 失衡效率: '失衡效率。' },
  'gear-set-qing-bo': { 连携冷却: '连携冷却。' },
  'gear-set-tian-zai-fang-hu': { 战技: '首次施放战技返还技力。' },
  'gear-set-tuo-huang': { 连携冷却: '连携冷却。' },
};
