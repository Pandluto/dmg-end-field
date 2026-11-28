import fs from 'node:fs';
import path from 'node:path';

const [tableDirectory, baselinePath, outputDirectory] = process.argv.slice(2);
if (!tableDirectory || !baselinePath || !outputDirectory) {
  throw new Error('Usage: node scripts/import-ake-share-data.mjs <table-dir> <baseline-share-data> <output-dir>');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'), (_key, value, context) => {
    if (typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source)) {
      return context.source;
    }
    return value;
  });
}

const table = (name) => readJson(path.join(tableDirectory, name + '.json'));
const texts = table('I18nTextTable_CN');
const items = table('ItemTable');
const skills = table('SkillPatchTable');
const images = table('asset-sync-index').datasets.images;
const archive = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
if (archive.type !== 'def.localdata.archive.v1') throw new Error('Expected a full Share Data archive.');
const local = archive.storage.local;
const sourceManifest = table('manifest');
const sourceRelease = sourceManifest.versions.find(({ id }) => id === sourceManifest.latest);
if (sourceRelease?.id !== '1.7.2@12190603-5') throw new Error('Expected the audited AKEData 1.7.2 source snapshot.');
archive.id = 'ake-1.7.2-12190603-5';
archive.createdAt = new Date(sourceRelease.publishedAt).toISOString();
archive.exportedAt = archive.createdAt;
const operators = local['def.operator-editor.library.v1'];
const weapons = local['def.weapon-sheet.library.v1'];
const gearSets = local['def.equipment-sheet.library.v1'].gearSets;
const imagePlan = {};
const changes = { operators: [], weapons: [], equipment: [], notes: [] };

function text(ref) {
  return texts[String(ref?.id)] || ref?.text || '';
}

function label(id) {
  const name = text(items[id]?.name);
  if (!name) throw new Error('Missing ItemTable name for ' + id);
  return name;
}

function image(relativePath, spriteId, directories) {
  for (const directory of directories) {
    const source = 'assets/beyond/dynamicassets/gameplay/ui/sprites/' + directory + '/' + spriteId + '.png';
    const metadata = images.files[source];
    if (!metadata) continue;
    const url = 'https://data.akedata.wiki/' + images.root + '/' + source.split('/').map(encodeURIComponent).join('/');
    imagePlan[relativePath] = { url, md5: metadata.md5, size: metadata.size };
    return 'assets/images/' + relativePath;
  }
  throw new Error('No indexed sprite for ' + spriteId);
}

function tidy(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid source value ' + value);
  return Number(value.toFixed(8));
}

const weaponTypes = { 1: '单手剑', 2: '手铳', 3: '双手剑', 4: '施术单元', 5: '长柄武器' };
const statNames = { str: '力量提升', agi: '敏捷提升', wisd: '智识提升', will: '意志提升', mainattr: '主能力提升',
  subattr: '副能力提升', atk: '攻击提升', crystdam: '寒冷伤害提升', naturaldam: '自然伤害提升',
  electrondam: '电磁伤害提升', physpell: '源石技艺提升', heal: '治疗效率提升', usgs: '终结技充能效率提升' };
const flatStats = new Set(['str', 'agi', 'wisd', 'will', 'mainattr', 'subattr', 'physpell']);

function blackboard(level) {
  return Object.fromEntries(level.blackboard.map(({ key, value }) => [key, tidy(value)]));
}

function formatted(value, unit) {
  return unit === 'flat' ? String(value) : String(Number((value * 100).toFixed(4))) + '%';
}

function skillRows(id) {
  const levels = skills[id]?.SkillPatchDataBundle;
  if (!levels?.length) throw new Error('Missing SkillPatchTable rows for ' + id);
  return levels;
}

const passive = 'passive';
const condition = 'condition';
const countable = 'countable';
const weaponEffects = {
  wpn_claym_0019: [
    ['primary_attr_up', '主能力', 'mainStatBoost', passive, 'percent'],
    ['cryst_dmg_up', '战技施加寒冷或灼热附着后', 'iceDmgBonus', condition, 'percent'],
    ['spell_dmg_up', '为其他干员施加法术增幅后', 'magicDmgBonus', condition, 'percent'],
  ],
  wpn_claym_0018: [
    ['atk_up', '攻击力', 'atkPercentBoost', passive, 'percent'],
    ['combo_dmg_up', '定身或施放终结技后的下次连携技', 'chainSkillDmgBonus', condition, 'percent'],
  ],
  wpn_sword_0026: [
    ['dmg_up', '入战后全队伤害', 'allDmgBonus', condition, 'percent'],
    ['phy_spell_up', '入战后全队源石技艺强度', 'sourceSkillBoost', condition, 'flat'],
  ],
  wpn_sword_0025: [
    ['phy_spell_up', '源石技艺强度', 'sourceSkillBoost', passive, 'flat'],
    ['atk_up', '自身技能施加导电后全队攻击', 'atkPercentBoost', condition, 'percent'],
    ['pulse_dmg_up', '消耗法术附着后', 'electricDmgBonus', condition, 'percent'],
  ],
  wpn_lance_0017: [
    ['ultimate_gain_up', '终结技充能效率', 'ultimateChargeEfficiency', passive, 'percent'],
    ['atk_up', '自身技能恢复技力后全队攻击', 'atkPercentBoost', countable, 'percent', 'max_stack'],
    ['spell_dmg_up', '自身造成法术爆发后全队法术伤害', 'magicDmgBonus', condition, 'percent'],
  ],
  wpn_lance_0018: [
    ['nature_dmg_up', '自然伤害', 'natureDmgBonus', passive, 'percent'],
    ['nature_dmg_up2', '自身造成自然爆发后', 'natureDmgBonus', condition, 'percent'],
    ['spell_dmg_up', '自身技能恢复技力后全队法术伤害', 'magicDmgBonus', condition, 'percent'],
  ],
  wpn_sword_0023: [
    ['hp_up', '最大生命值', 'hpPercent', passive, 'percent'],
    ['phy_spell_up', '受装备者连携技治疗后', 'sourceSkillBoost', condition, 'flat'],
    ['spell_dmg_up', '受装备者连携技治疗后', 'magicDmgBonus', condition, 'percent'],
  ],
  wpn_sword_0024: [
    ['atk_up', '攻击力', 'atkPercentBoost', passive, 'percent'],
    ['phy_spell_up', '自身连携技施加电磁附着后', 'sourceSkillBoost', condition, 'flat'],
    ['pulse_dmg_up', '自身连携技施加电磁附着后', 'electricDmgBonus', condition, 'percent'],
  ],
};

function weaponSkill(id, slot, weaponId) {
  const rows = skillRows(id);
  const result = { name: text(rows[0].skillName), effects: {}, levels: {} };
  if (slot < 2) {
    const key = rows[0].blackboard[0]?.key;
    const statType = statNames[key];
    if (!statType || !result.name) throw new Error('Unknown weapon stat ' + id);
    result.statType = statType;
    for (const level of rows) {
      const value = blackboard(level)[key];
      result.levels[level.level] = { value, description: statType + ' +' + formatted(value, flatStats.has(key) ? 'flat' : 'percent') };
    }
    return result;
  }
  result.statType = '';
  const effects = weaponEffects[weaponId];
  for (const [key, name, type, category, unit, stackKey] of effects) {
    const levels = Object.fromEntries(rows.map((row) => [row.level, tidy(blackboard(row)[key])]));
    result.effects[key] = { effectId: key, schemaVersion: 2, effectKind: 'modifier',
      name, type, category, unit, valueMode: 'fixed', levels };
    if (stackKey) result.effects[key].maxStacks = blackboard(rows[0])[stackKey];
  }
  for (const level of rows) {
    const values = blackboard(level);
    result.levels[level.level] = {
      description: text(level.description).replace(/<[^>]+>/g, '').replace(/\{([^}:]+)(?::([^}]+))?\}/g, (match, key, spec) =>
        key in values ? formatted(values[key], spec?.endsWith('%') ? 'percent' : 'flat') : match),
    };
  }
  return result;
}

const enabledWeaponsFile = path.join(tableDirectory, 'dmg-enabled-weapons.json');
const enabledWeapons = fs.existsSync(enabledWeaponsFile)
  ? readJson(enabledWeaponsFile)
  : Object.keys(weaponEffects);
const weaponTable = table('WeaponBasicTable');
const attackCurves = table('WeaponUpgradeTemplateTable');
const weaponNames = new Set(Object.values(weapons).map(({ name }) => name));
for (const id of enabledWeapons) {
  const row = weaponTable[id];
  const name = label(id);
  if (weapons[id] || weaponNames.has(name)) throw new Error('Duplicate weapon ' + name);
  const attackGrowth = Object.fromEntries(attackCurves[row.levelTemplateId].list.map((r) => [r.weaponLv, r.baseAtk]));
  if (Object.keys(attackGrowth).length !== row.maxLv) throw new Error('Incomplete attack growth for ' + id);
  weapons[id] = { id, name, rarity: row.rarity, type: weaponTypes[row.weaponType],
    description: '', imgUrl: image('img-wepaon/' + id + '.png', items[id].iconId, ['itemicon', 'itemiconbig']),
    attackGrowth, skills: Object.fromEntries(row.weaponSkillList.map((skillId, index) => [
      'skill' + (index + 1), weaponSkill(skillId, index, id),
    ])) };
  changes.weapons.push({ id, name });
}

const equipmentStats = {
  Agi: ['agilityBoost', '敏捷', 'flat'], Str: ['strengthBoost', '力量', 'flat'],
  Wisd: ['intelligenceBoost', '智识', 'flat'], Will: ['willBoost', '意志', 'flat'],
  Main: ['mainStatBoost', '主能力', 'percent'], Sub: ['subStatBoost', '副能力', 'percent'],
  CriticalRate: ['critRateBoost', '暴击率', 'percent'],
  FireAndNaturalDamageIncrease: ['fireNatureDmgBonus', '灼热与自然伤害', 'percent'],
  CrystAndPulseDamageIncrease: ['iceElectricDmgBonus', '寒冷与电磁伤害', 'percent'],
  PhysicalDamageIncrease: ['physicalDmgBonus', '物理伤害', 'percent'],
  UltimateSpGainScalar: ['ultimateChargeEfficiency', '终结技充能效率', 'percent'],
  UltimateSkillDamageIncrease: ['ultimateDmgBonus', '终结技伤害', 'percent'],
  NormalAttackDamageIncrease: ['normalAttackDmgBonus', '普通攻击伤害', 'percent'],
  NormalSkillDamageIncrease: ['skillDmgBonus', '战技伤害', 'percent'],
  ComboSkillDamageIncrease: ['chainSkillDmgBonus', '连携技伤害', 'percent'],
  HealOutputIncrease: ['healingBonus', '治疗效率', 'percent'],
  PhysicalAndSpellInflictionEnhance: ['sourceSkillBoost', '源石技艺强度', 'flat'],
};
const equipmentParts = ['护甲', '护手', '配件'];
const suits = table('EquipSuitTable');
const setsByName = Object.fromEntries(Object.values(gearSets).map((set) => [set.name, set]));
const equipmentNames = new Set(Object.values(gearSets).flatMap((set) => Object.values(set.equipments).map((item) => item.name)));
for (const [id, row] of Object.entries(table('EquipTable'))) {
  const name = label(id);
  if (equipmentNames.has(name)) continue;
  const suitName = text(suits[row.suitID]?.list[0]?.suitName);
  const noSetGroup = ['涉渊', '纾难'].find((prefix) => name.startsWith(prefix));
  const set = setsByName[suitName || noSetGroup];
  if (!set) continue;
  const effects = {};
  for (const [index, modifier] of row.displayAttrModifiers.entries()) {
    const stat = equipmentStats[modifier.packAttrType];
    if (!stat) throw new Error('Unknown equipment stat ' + modifier.packAttrType + ' on ' + id);
    const [typeKey, label, unit] = stat;
    const effectId = 'effect' + (index + 1);
    const source = row.equipAttrModifiers.find((entry) => entry.attrIndex === modifier.attrIndex);
    const values = source?.attrValues ?? [modifier.attrValue, ...modifier.enhancedAttrValues];
    if (values.length !== 4) throw new Error('Incomplete equipment levels for ' + id);
    effects[effectId] = { effectId, label, typeKey, unit,
      category: ['Str', 'Agi', 'Wisd', 'Will'].includes(modifier.packAttrType) ? 'ability' : 'buff',
      levels: Object.fromEntries(values.map((value, level) => [level, tidy(value)])),
      raw: label + '：' + values.map((value) => formatted(value, unit)).join('/') };
  }
  const fixedValue = tidy(row.displayBaseAttrModifier.attrValue);
  set.equipments[id] = {
    equipmentId: id, name, part: equipmentParts[row.partType],
    imgUrl: image('img-equipment/icon_cn/' + name + '.png', items[id].iconId, ['itemicon', 'itemiconbig']),
    fixedStat: { label: '防御力', typeKey: 'defense', unit: 'flat', value: fixedValue, raw: '防御力：+' + fixedValue },
    effects,
  };
  equipmentNames.add(name);
  changes.equipment.push({ id, name, set: set.name });
}

const operatorIds = ['chr_0036_jsspsi', 'chr_0037_minghe', 'chr_0038_purrche', 'chr_0040_sweetpie'];
const characterTable = table('CharacterTable');
const growthTable = table('CharGrowthTable');
const potentialEffects = table('PotentialTalentEffectTable');
const attributeTypes = { hp: 1, atk: 2, strength: 39, agility: 40, intelligence: 41, will: 42 };
const statLabels = { 39: '力量', 40: '敏捷', 41: '智识', 42: '意志' };
const professions = { 0: '近卫', 2: '重装', 4: '辅助', 5: '术师', 7: '先锋', 8: '突击' };
const elements = { Cryst: 'ice', Pulse: 'electric', Physical: 'physical', Natural: 'nature' };
const levelKeys = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'];
const skillButtons = { 0: 'A', 1: 'B', 2: 'Q', 3: 'E' };

function operatorAttributes(row) {
  const levels = new Map();
  for (const item of row.attributes) {
    const attrs = Object.fromEntries(item.Attribute.attrs.map((entry) => [entry.attrType, entry.attrValue]));
    levels.set(attrs[0], attrs);
  }
  return Object.fromEntries(Object.entries(attributeTypes).map(([name, type]) => [name,
    Object.fromEntries([1, 20, 40, 60, 80, 90].map((level) => ['level' + level, tidy(levels.get(level)[type])])),
  ]));
}

function coefficient(skillId, keys) {
  return { skillId, keys: Array.isArray(keys) ? keys : [keys] };
}

function makeHit(definition, displayName, element, buttonType) {
  const rows = skillRows(definition.skillId);
  const levels = {};
  for (const row of rows) {
    const values = blackboard(row);
    const key = definition.keys.find((name) => typeof values[name] === 'number');
    if (!key) throw new Error('Missing attack coefficient on ' + definition.skillId + ' level ' + row.level);
    const level = levelKeys[row.level - 1];
    if (!level) throw new Error('Unsupported operator skill level ' + row.level);
    levels[level] = values[key];
  }
  if (Object.keys(levels).length !== levelKeys.length) throw new Error('Incomplete operator skill ' + definition.skillId);
  return { displayName, element, skillType: buttonType, levels };
}

function operatorDraft(id) {
  const row = characterTable[id];
  const displayName = text(row.name);
  const groups = Object.fromEntries(Object.values(growthTable[id].skillGroupMap).map((group) => [group.skillGroupType, group]));
  const element = elements[row.charTypeId];
  const attackElement = id === 'chr_0037_minghe' ? 'physical' : element;
  const folder = 'img-operator/' + displayName + '/';
  const avatarUrl = image(folder + displayName + '.png', 'icon_' + id, ['charicon']);
  const draft = {
    id, name: displayName, avatarUrl, level: 90, rarity: row.rarity, profession: professions[row.profession],
    weapon: weaponTypes[row.weaponType], element, mainStat: statLabels[row.mainAttrType], subStat: statLabels[row.subAttrType],
    attributes: operatorAttributes(row), skills: {}, buffs: { skill: { effects: {} }, talent: { effects: {} }, potential: { effects: {} } },
  };
  if (!draft.profession || !draft.weapon || !draft.element || !draft.mainStat || !draft.subStat) {
    throw new Error('Unmapped operator fields for ' + id);
  }
  function addSkill(groupType, suffix, definitions, damageElement = element) {
    const group = groups[groupType];
    const buttonType = skillButtons[groupType];
    const name = suffix ? text(group.name) + '·' + suffix : text(group.name);
    const number = Object.values(draft.skills).filter((skill) => skill.buttonType === buttonType).length + 1;
    const iconUrl = image(folder + group.icon + '.png', group.icon, ['skillicon']);
    const hitMeta = Object.fromEntries(definitions.map((definition, index) => {
      const packet = definition.name || (definitions.length === 1 ? name : '第' + (index + 1) + '段');
      return ['hit' + (index + 1), makeHit(definition, packet, damageElement, buttonType)];
    }));
    draft.skills['skill-' + buttonType + '-' + number] = { displayName: name, buttonType, iconUrl,
      hitCount: definitions.length, hitMeta };
  }
  const rawCoefficient = (suffix, keys) => coefficient(id + '_' + suffix, keys);
  const attacks = groups[0].skillIdList.filter((skillId) => /_attack\d+$/.test(skillId));
  addSkill(0, '', attacks.map((skillId) => coefficient(skillId, ['display_atk_scale', 'atk_scale'])), attackElement);
  for (const subAttack of groups[0].skillIdList) {
    if (/_power_?attack$/.test(subAttack)) addSkill(0, '处决', [coefficient(subAttack, 'atk_scale')], attackElement);
    if (/_plunging_attack_end$/.test(subAttack)) addSkill(0, '下落', [coefficient(subAttack, 'atk_scale')], attackElement);
  }

  function buff(group, key, name, type, value, unit, description, category = condition, maxStacks) {
    draft.buffs[group].effects[key] = {
      schemaVersion: 2, effectId: key, effectKind: 'modifier', valueMode: 'fixed',
      name, type, value: tidy(value), unit, category, description, ...(maxStacks ? { maxStacks } : {}),
    };
  }

  if (id.endsWith('_jsspsi')) {
    addSkill(1, '直接伤害', [rawCoefficient('normal_skill', 'atk_scale')]);
    addSkill(3, '基础伤害', [rawCoefficient('combo_skill', 'display_atk_scale')]);
    addSkill(3, '每层附着追加倍率', [rawCoefficient('combo_skill', 'atk_scale2_1')]);
    addSkill(2, '墨龙', [rawCoefficient('ultimate_skill', 'display_atk_scale')]);
    const maxAmplify = blackboard(skillRows(id + '_ultimate_skill').at(-1)).enhance_final;
    buff('skill', 'ultimate-ice-amp-m3', '终结技 M3·寒冷增幅', 'iceAmplify', maxAmplify, 'percent', '终结技后全队生效 12 秒。');
    buff('skill', 'ultimate-fire-amp-m3', '终结技 M3·灼热增幅', 'fireAmplify', maxAmplify, 'percent', '终结技后全队生效 12 秒。');
    changes.notes.push('祀：连携附着追加倍率可单独选取。笔意储存的是实际伤害的比例，未作为普通攻击倍率计算。');
  }

  if (id.endsWith('_minghe')) {
    addSkill(1, '', [rawCoefficient('normalskill_1', 'atk_scale'), rawCoefficient('normalskill_1', 'atk_scale2')], 'physical');
    addSkill(1, '奔霆', [rawCoefficient('normalskill_2', 'atk_scale'), rawCoefficient('normalskill_2', 'atk_scale2')]);
    addSkill(3, '', [rawCoefficient('combo_skill', 'atk_scale1'), rawCoefficient('combo_skill', 'atk_scale1'),
      rawCoefficient('combo_skill', 'atk_scale2')]);
    addSkill(2, '', [...Array.from({ length: 7 }, () => rawCoefficient('ultimate_skill', 'atk_scale')),
      { ...rawCoefficient('ultimate_skill', 'atk_scale2'), name: '澄锋' },
      { ...rawCoefficient('ultimate_skill', 'atk_scale3'), name: '坠地' }]);
    const stage2 = potentialEffects[id + '_talent_2_2'].dataList[0].attachBuff.blackboard;
    const sourceSkills = stage2.find(({ key }) => key === 'yuanshi_add').value;
    buff('talent', 'bronze-thunder-source-skill', '霆曦宴夜·全队源石技艺', 'sourceSkillBoost',
      sourceSkills, 'flat', '突破后施放奔霆时生效，持续 20 秒。');
    changes.notes.push('明河：镇影与奔霆分开；普攻、镇影为物理，其余列出的技能为电磁。殷雷层数、猛击触发和技艺强度联动须按独立机制核对。');
  }

  if (id.endsWith('_purrche')) {
    addSkill(1, '格挡反击', [rawCoefficient('normal_skill_counter', 'atk_scale')], 'nature');
    addSkill(3, '炸弹', [rawCoefficient('combo_skill', 'atk_scale_boom')]);
    addSkill(3, '手工作业', [rawCoefficient('combo_skill', 'display_atk_scale_blackhole')]);
    addSkill(2, '炸弹', [rawCoefficient('ultimate_skill', 'atk_scale')]);
    addSkill(2, '手工作业', [rawCoefficient('ultimate_skill', 'display_atk_scale_blackhole')]);
    addSkill(2, '代言人的特殊赠礼', [rawCoefficient('ultimate_skill', 'atk_scale_ult')]);
    const uniqueGift = blackboard(skillRows(id + '_ultimate_skill').at(-1));
    buff('skill', 'special-gift-vulnerability-m3', '特殊赠礼 M3·法术脆弱', 'magicVulnerability',
      uniqueGift.rate_vul, 'percent', '终结技抽到特殊赠礼后生效，持续 5 秒。');
    changes.notes.push('噗切娜：各礼物独立计算；治疗和概率不会混入确定伤害。');
  }

  if (id.endsWith('_sweetpie')) {
    addSkill(1, '基础伤害', [rawCoefficient('normal_skill', 'atk_scale'), rawCoefficient('normal_skill', 'atk_scale_1')]);
    addSkill(1, '每层热切天性追加', [rawCoefficient('normal_skill', 'atk_scale_per_weapon')]);
    addSkill(3, '', [rawCoefficient('combo_skill', 'atk_scale')]);
    addSkill(2, '', ['atk_scale', 'atk_scale_2', 'atk_scale_3'].map((key) => rawCoefficient('ultimate_skill', key)));
    const talent = potentialEffects[id + '_talent_1_3'].dataList[0].attachSkill.blackboard;
    const stats = Object.fromEntries(talent.map(({ key, value }) => [key, value]));
    buff('talent', 'weapon-return-arts', '无底武器库·法术伤害', 'magicDmgBonus', stats.atk_up,
      'percent', '最高天赋等级，收回武器后每层持续 15 秒。', countable, stats.stack);
    buff('talent', 'weapon-return-nature', '无底武器库·自然伤害额外提升', 'natureDmgBonus', stats.atk_up,
      'percent', '最高天赋等级，收回武器后每层持续 15 秒。', countable, stats.stack);
    changes.notes.push('小刻：终结技三段分别计算，战技的热切天性额外倍率单独列出。');
  }

  const bonusTypes = { 39: 'strengthBoost', 40: 'agilityBoost', 41: 'intelligenceBoost', 42: 'willBoost',
    54: 'natureDmgBonus', 87: 'sourceSkillBoost' };
  for (const effect of potentialEffects[id + '_potential_2']?.dataList ?? []) {
    const stat = effect.attrModifier;
    const type = bonusTypes[stat.attrType];
    if (!type || !stat.attrValue) continue;
    const percent = type === 'natureDmgBonus';
    buff('potential', 'potential-2-' + type, '二潜·' + (statLabels[stat.attrType] || (percent ? '自然伤害' : '源石技艺')),
      type, stat.attrValue, percent ? 'percent' : 'flat', '第二潜能解锁。', passive);
  }

  return draft;
}

for (const id of operatorIds) {
  const draft = operatorDraft(id);
  if (operators[id] || Object.values(operators).some((value) => value.name === draft.name)) {
    throw new Error('Duplicate operator ' + draft.name);
  }
  operators[id] = draft;
  changes.operators.push({ id, name: draft.name, skills: Object.values(draft.skills).map(({ displayName }) => displayName) });
}


function writeJson(name, value) {
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, name), JSON.stringify(value, null, 2) + '\n');
}

writeJson('share-data-ake-1.7.2.json', archive);
writeJson('image-plan.json', imagePlan);
writeJson('changes.json', changes);
console.log(JSON.stringify({
  operators: Object.keys(operators).length,
  weapons: Object.keys(weapons).length,
  newEquipment: changes.equipment.length,
  newImages: Object.keys(imagePlan).length,
}));
