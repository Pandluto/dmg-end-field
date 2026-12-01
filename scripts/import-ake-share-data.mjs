import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { addLegacyLayerBuffs, addOperatorBuffs } from './ake-new-operator-buffs.mjs';
import { applyAke039OperatorBuffs } from './ake-039-buffs.mjs';
import { applyLegacySkillStages } from './lib/ake-legacy-skill-stages.mjs';
import { applyTyphoeaArrowfieldCorrection, typhoeaArrowfield } from './lib/ake-typhoea-multiplier-corrections.mjs';
import { equipmentAffixSource } from './lib/ake-equipment-values.mjs';
import {
  displayRows, displayedMultiplier, formatSkillDescription, inferredWeaponEffects, levels as levelKeys,
  mappedModifier, normalAttackElement, plainText, requiredText,
} from './lib/ake-import-rules.mjs';

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: {
  'expect-version': { type: 'string' }, refresh: { type: 'string', multiple: true },
  exclude: { type: 'string' }, 'zero-damage-allowlist': { type: 'string' },
  'apply-legacy-skill-corrections': { type: 'boolean' },
  execution: { type: 'string' },
} });
const [tableDirectory, baselinePath, outputDirectory, ...extraRefresh] = positionals;
if (!tableDirectory || !baselinePath || !outputDirectory) {
  throw new Error('Usage: node scripts/import-ake-share-data.mjs <table-dir> <baseline-share-data> <output-dir> [--expect-version id] [--refresh id ...] [--execution <directory>]');
}
if (extraRefresh.length && !options.refresh?.length) throw new Error('Unexpected argument: ' + extraRefresh[0]);
const refresh = new Set([...(options.refresh ?? []), ...extraRefresh].flatMap(value => value.split(',')).filter(Boolean));
const refreshed = new Set();

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), (_key, value, context) => {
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
const baselineBytes = fs.readFileSync(baselinePath);
const baseline = JSON.parse(baselineBytes.toString('utf8').replace(/^\uFEFF/, ''));
const archive = structuredClone(baseline);
if (archive.type !== 'def.localdata.archive.v1') throw new Error('Expected a full Share Data archive.');
const local = archive.storage.local;
const sourceManifest = table('manifest');
const sourceRelease = sourceManifest.versions.find(({ id }) => id === sourceManifest.latest);
if (!sourceRelease || !/^[\w.-]+@[\w.-]+$/.test(sourceRelease.id)) throw new Error('Invalid manifest latest version.');
if (options['expect-version'] && sourceRelease.id !== options['expect-version']) throw new Error('Unexpected AKEData version: ' + sourceRelease.id);
const operators = local['def.operator-editor.library.v1'];
const weapons = local['def.weapon-sheet.library.v1'];
const gearSets = local['def.equipment-sheet.library.v1'].gearSets;
const imagePlan = {};
const changes = { version: sourceRelease.id, operators: [], weapons: [], equipment: [], equipmentSets: [],
  skipped: [], refreshed: [], needsReview: [], corrections: [], notes: [] };
const policy = readJson(new URL('./data/ake-policy.json', import.meta.url));
const exclusions = options.exclude ? readJson(options.exclude) : {};
const zeroDamage = { ...policy.zeroDamageAllowlist, ...(options['zero-damage-allowlist'] ? readJson(options['zero-damage-allowlist']) : {}) };

function exclusion(kind, id) {
  return exclusions[kind]?.[id] ?? policy.exclude[kind]?.[id];
}

function shouldRefresh(id, existingKey = id) {
  const requested = [id, existingKey].filter(key => refresh.has(key));
  requested.forEach(key => refreshed.add(key));
  return requested.length > 0;
}

function skip(kind, id, name, reason) {
  changes.skipped.push({ kind, id, name, reason });
}

function preserveHistoricalRecord(previous, next, id) {
  if (!previous) return next;
  const changesByField = {};
  for (const key of ['attributes', 'skills', 'attackGrowth', 'fixedStat', 'effects']) {
    if (Object.hasOwn(previous, key) && Object.hasOwn(next, key) && !isDeepStrictEqual(previous[key], next[key])) {
      changesByField[key] = previous[key];
    }
  }
  if (next.skills && previous.skills) {
    for (const [key, skill] of Object.entries(next.skills)) {
      const oldSkill = previous.skills[key];
      if (!oldSkill) continue;
      next.skills[key] = { ...oldSkill, ...skill };
      if (!skill.hitMeta || !oldSkill.hitMeta) continue;
      if (isDeepStrictEqual(oldSkill.hitMeta, skill.hitMeta)) {
        const oldValueNotes = oldSkill.description?.split('\n').filter(line => line.startsWith('旧值（M3）：'));
        if (oldValueNotes?.length) next.skills[key].description = [skill.description, ...oldValueNotes].filter(Boolean).join('\n');
        continue;
      }
      const oldValues = Object.values(oldSkill.hitMeta).map(hit => hit.levels?.M3).filter(Number.isFinite);
      if (oldValues.length) {
        next.skills[key].description = [skill.description, '旧值（M3）：' + oldValues.map(value => formatted(value, 'percent')).join(' / ')].filter(Boolean).join('\n');
      }
    }
    next.skills = { ...previous.skills, ...next.skills };
  }
  if (!next.description && previous.description) next.description = previous.description;
  changes.refreshed.push({ id, oldValues: changesByField });
  return { ...previous, ...next };
}

function text(ref) {
  return texts[String(ref?.id)] || ref?.text || '';
}

function label(id) {
  return requiredText(text, items[id]?.name, 'ItemTable ' + id);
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

const weaponTypes = { 1: '单手剑', 2: '法术单元', 3: '双手剑', 5: '长柄武器', 6: '手铳' };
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
  const result = { name: requiredText(text, rows[0].skillName, id), effects: {}, levels: {} };
  if (slot < 2) {
    const key = rows[0].blackboard[0]?.key;
    const flatAttack = slot === 1 && key === 'atk_up' && /\{atk_up:0\}/.test(text(rows[0].description));
    const statType = flatAttack ? 'flatAtk' : statNames[key];
    if (!statType || !result.name) throw new Error('Unknown weapon stat ' + id);
    result.statType = statType;
    for (const level of rows) {
      const value = level.blackboard.find(entry => entry.key === key)?.value;
      if (!Number.isFinite(value)) throw new Error('Invalid weapon stat ' + id + ' rank ' + level.level);
      const label = flatAttack ? '攻击力' : statType;
      result.levels[level.level] = { value, description: label + ' +' + formatted(value, flatAttack || flatStats.has(key) ? 'flat' : 'percent') };
    }
    return result;
  }
  result.statType = '';
  const effects = weaponEffects[weaponId] ?? inferredWeaponEffects(weaponId, blackboard(rows[0]), plainText(text(rows[0].description)));
  for (const [key, name, type, category, unit, stackKey] of effects) {
    const levels = Object.fromEntries(rows.map(row => {
      const value = row.blackboard.find(entry => entry.key === key)?.value;
      if (!Number.isFinite(value)) throw new Error('Invalid weapon effect ' + id + ' ' + key + ' rank ' + row.level);
      return [row.level, value];
    }));
    result.effects[key] = { effectId: key, schemaVersion: 2, effectKind: 'modifier',
      name, type, category, unit, valueMode: 'fixed', levels,
      ...(!weaponEffects[weaponId] && category !== 'passive' && { condition: name }) };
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
const weaponTable = table('WeaponBasicTable');
const enabledWeapons = fs.existsSync(enabledWeaponsFile)
  ? readJson(enabledWeaponsFile)
  : [...new Set([...Object.keys(weaponEffects).filter(id => weaponTable[id]), ...Object.keys(weaponTable)])];
const attackCurves = table('WeaponUpgradeTemplateTable');
const weaponNames = new Map(Object.entries(weapons).map(([id, weapon]) => [weapon.name, id]));
for (const id of enabledWeapons) {
  const row = weaponTable[id];
  if (!row) throw new Error('Unknown enabled weapon: ' + id);
  const name = label(id);
  const reason = exclusion('weapons', id);
  if (reason) { skip('weapon', id, name, reason); continue; }
  const existingKey = weapons[id] ? id : weaponNames.get(name) ?? id;
  if (weapons[existingKey] && !shouldRefresh(id, existingKey)) { skip('weapon', id, name, 'already present'); continue; }
  const attackGrowth = Object.fromEntries(attackCurves[row.levelTemplateId].list.map((r) => [r.weaponLv, r.baseAtk]));
  if (Object.keys(attackGrowth).length !== row.maxLv) throw new Error('Incomplete attack growth for ' + id);
  if (!weaponTypes[row.weaponType]) throw new Error('Unmapped weapon type ' + row.weaponType + ' on ' + id);
  weapons[existingKey] = preserveHistoricalRecord(weapons[existingKey], { id: existingKey, name, rarity: row.rarity, type: weaponTypes[row.weaponType],
    description: '', imgUrl: image('img-wepaon/' + id + '.png', items[id].iconId, ['itemicon', 'itemiconbig']),
    attackGrowth, skills: Object.fromEntries(row.weaponSkillList.map((skillId, index) => [
      'skill' + (index + 1), weaponSkill(skillId, index, id),
    ])) }, existingKey);
  changes.weapons.push({ id: existingKey, name, sourceId: id });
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
  AllSkillDamageIncrease: ['allSkillDmgBonus', '全技能伤害', 'percent'],
  DamageToBrokenUnitIncrease: ['imbalanceDmgBonus', '对失衡目标伤害', 'percent'],
  SpellDamageIncrease: ['magicDmgBonus', '法术伤害', 'percent'],
  AllDamageTakenScalar: ['damageReduction', '全伤害减免', 'percent'],
  PhysicalAndSpellInflictionEnhance: ['sourceSkillBoost', '源石技艺强度', 'flat'],
};
const scaledEquipmentStats = {
  Atk: { 6: ['atkPercentBoost', '攻击力', 'percent'], 7: ['flatAtk', '攻击力', 'flat'] },
  MaxHp: { 6: ['hpPercent', '最大生命值', 'percent'], 7: ['hp', '最大生命值', 'flat'] },
};
const equipmentParts = ['护甲', '护手', '配件'];
const suits = table('EquipSuitTable');
const equipmentTable = table('EquipTable');
const setsByName = new Map(Object.values(gearSets).map(set => [set.name, set]));
const generatedSetIds = new Set();
const equipmentByName = new Map(Object.values(gearSets).flatMap(set => Object.entries(set.equipments).map(([key, item]) => [item.name, { set, key, item }])));
const includedRarities = Object.entries(equipmentTable)
  .filter(([id]) => equipmentByName.has(text(items[id]?.name)))
  .map(([id]) => items[id].rarity).filter(Number.isFinite);
const minRarity = includedRarities.length ? Math.min(...includedRarities) : 0;

function addEquipmentSet(suitId, suitName, definition) {
  const threePieceBuffs = {};
  const rows = definition.list.filter(row => row.equipCnt === 3);
  for (const suitEffect of rows) {
    const level = skillRows(suitEffect.skillID).find(row => row.level === suitEffect.skillLv);
    if (!level) throw new Error('Missing three-piece data for ' + suitId);
    const values = blackboard(level);
    const raw = formatSkillDescription(text(level.description), values);
    const keys = Object.keys(values);
    let review = false;
    for (const key of keys) {
      const mapping = mappedModifier(key);
      const source = plainText(text(level.description));
      const sentence = source.split(/[。；\n]/).find(line => line.includes('{' + key));
      if (!sentence) continue;
      if (!mapping) { review = true; continue; }
      const effectId = 'buff-' + key;
      const supportsStacks = values.max_stack > 1 && /每层|叠加/.test(sentence);
      threePieceBuffs[effectId] = { schemaVersion: 2, effectKind: 'modifier', effectId,
        name: suitName + '·三件套 ' + formatSkillDescription(sentence, values), type: mapping[0], typeKey: mapping[0],
        category: supportsStacks ? 'countable' : /时|后|当|触发/.test(sentence) ? 'condition' : 'passive',
        ...(supportsStacks && { maxStacks: values.max_stack }),
        unit: mapping[1], valueMode: 'fixed', value: values[key], description: raw, raw,
      };
    }
    if (review || !Object.keys(threePieceBuffs).length) {
      changes.needsReview.push({ kind: 'equipmentSetEffect', id: suitId, name: suitName, sourceSkill: suitEffect.skillID, raw, values });
      threePieceBuffs['source-' + suitEffect.skillID] = {
        effectId: 'source-' + suitEffect.skillID, name: suitName + '·三件套原文', category: 'empty',
        typeKey: '', type: '', unit: 'flat', description: raw, raw,
      };
    }
  }
  if (!rows.length) changes.needsReview.push({ kind: 'equipmentSetEffect', id: suitId, name: suitName, reason: 'missing three-piece effect' });
  const set = { gearSetId: suitId, name: suitName, equipments: {}, threePieceBuffs };
  gearSets[suitId] = set;
  generatedSetIds.add(suitId);
  setsByName.set(suitName, set);
  changes.equipmentSets.push({ id: suitId, name: suitName });
  return set;
}

const reviewedSets = new Set();
for (const [id, row] of Object.entries(equipmentTable)) {
  const name = label(id);
  const existing = equipmentByName.get(name);
  if (existing && !shouldRefresh(id, existing.key)) { skip('equipment', id, name, 'already present'); continue; }
  const suit = suits[row.suitID];
  const suitName = suit ? requiredText(text, suit.list[0]?.suitName, row.suitID) : '';
  const noSetGroup = ['涉渊', '纾难'].find((prefix) => name.startsWith(prefix));
  let set = existing?.set ?? setsByName.get(suitName || noSetGroup);
  if (set && generatedSetIds.has(row.suitID) && items[id].rarity < minRarity) {
    changes.needsReview.push({ kind: 'equipment', id, name, reason: 'below catalog rarity' });
    continue;
  }
  if (!set && suit) {
    const reason = exclusion('equipmentSets', row.suitID) ?? (items[id].rarity < minRarity ? 'below catalog rarity' : null);
    if (reason) {
      const reviewKey = row.suitID + ':' + reason;
      if (!reviewedSets.has(reviewKey)) {
        changes.needsReview.push({ kind: 'equipmentSet', id: row.suitID, name: suitName, reason, members: suit.equipList });
        reviewedSets.add(reviewKey);
      }
      continue;
    }
    set = addEquipmentSet(row.suitID, suitName, suit);
  }
  if (!set) {
    changes.needsReview.push({ kind: 'equipment', id, name, reason: 'no matching equipment set' });
    continue;
  }
  const effects = {};
  for (const [index, modifier] of row.displayAttrModifiers.entries()) {
    const { source, values } = equipmentAffixSource(row, modifier);
    const stat = equipmentStats[modifier.packAttrType] ?? scaledEquipmentStats[modifier.packAttrType]?.[source?.modifierType ?? modifier.modifierType];
    if (!stat) throw new Error('Unknown equipment stat ' + modifier.packAttrType + ' on ' + id);
    const [typeKey, label, unit] = stat;
    const effectId = 'effect' + (index + 1);
    effects[effectId] = { effectId, label, typeKey, unit,
      category: ['Str', 'Agi', 'Wisd', 'Will'].includes(modifier.packAttrType) ? 'ability' : 'buff',
      levels: Object.fromEntries(values.map((value, level) => [level, value])),
      raw: label + '：' + values.map((value) => formatted(value, unit)).join('/') };
  }
  const fixedValue = tidy(row.displayBaseAttrModifier.attrValue);
  const key = existing?.key ?? id;
  if (!equipmentParts[row.partType]) throw new Error('Unknown equipment part on ' + id);
  set.equipments[key] = preserveHistoricalRecord(existing?.item, {
    equipmentId: key, name, part: equipmentParts[row.partType],
    imgUrl: image('img-equipment/icon_cn/' + name + '.png', items[id].iconId, ['itemicon', 'itemiconbig']),
    fixedStat: { label: '防御力', typeKey: 'defense', unit: 'flat', value: fixedValue, raw: '防御力：+' + fixedValue },
    effects,
  }, key);
  equipmentByName.set(name, { set, key, item: set.equipments[key] });
  changes.equipment.push({ id: key, name, set: set.name, sourceId: id });
}

const characterTable = table('CharacterTable');
const growthTable = table('CharGrowthTable');
const characterPotentials = table('CharacterPotentialTable');
const potentialEffects = table('PotentialTalentEffectTable');
const attributeTypes = { hp: 1, atk: 2, strength: 39, agility: 40, intelligence: 41, will: 42 };
const statLabels = { 39: '力量', 40: '敏捷', 41: '智识', 42: '意志' };
const professions = { 0: '近卫', 2: '重装', 4: '辅助', 5: '术师', 7: '先锋', 8: '突击' };
const elements = { Cryst: 'ice', Pulse: 'electric', Physical: 'physical', Natural: 'nature', Fire: 'fire' };
const skillButtons = { 0: 'A', 1: 'B', 2: 'Q', 3: 'E' };
const coveredOperators = new Set(['chr_0036_jsspsi', 'chr_0037_minghe', 'chr_0038_purrche', 'chr_0040_sweetpie']);

function operatorAttributes(row) {
  const levels = new Map();
  for (const item of row.attributes) {
    const attrs = Object.fromEntries(item.Attribute.attrs.map((entry) => [entry.attrType, entry.attrValue]));
    levels.set(attrs[0], attrs);
  }
  return Object.fromEntries(Object.entries(attributeTypes).map(([name, type]) => [name,
    Object.fromEntries([1, 20, 40, 60, 80, 90].map((level) => {
      const raw = levels.get(level)?.[type];
      if (!Number.isFinite(raw)) throw new Error('Missing operator attribute ' + name + ' at level ' + level);
      return ['level' + level, Math.floor(raw)];
    })),
  ]));
}

function coefficient(skillId, keys) {
  return { skillId, keys: Array.isArray(keys) ? keys : [keys] };
}

function makeHit(definition, displayName, element, buttonType) {
  const rows = skillRows(definition.skillId);
  const levels = {};
  for (const row of rows) {
    const level = levelKeys[row.level - 1];
    if (!level) throw new Error('Unsupported operator skill level ' + row.level);
    const source = definition.skillId + ' level ' + row.level;
    if (definition.displayIndex !== undefined) {
      const shown = row.subDescDataList?.[definition.displayIndex];
      if (!shown || plainText(text(shown.name)) !== definition.name) throw new Error('Missing displayed line for ' + source + ': ' + definition.name);
      levels[level] = displayedMultiplier(shown.desc, source);
      continue;
    }
    const values = blackboard(row);
    const key = definition.keys.find((name) => typeof values[name] === 'number');
    if (!key) throw new Error('Missing attack coefficient on ' + source);
    const raw = values[key];
    if (definition.publishedOverride) {
      // These established overrides use the published display rows, which
      // are whole percentages even where the corresponding BB is more precise.
      const visible = displayRows(row, text, buttonType === 'A').map(shown => displayedMultiplier(shown.percent, source));
      const matching = visible.filter(value => Math.abs(value - raw) <= 0.00500001);
      if (new Set(matching).size === 1) { levels[level] = matching[0]; continue; }
    }
    levels[level] = Math.round((raw + Number.EPSILON) * 10000) / 10000;
  }
  if (Object.keys(levels).length !== levelKeys.length) throw new Error('Incomplete operator skill ' + definition.skillId);
  return { displayName, element, skillType: buttonType, levels };
}

function constantSkillNumber(skillId, readValue) {
  const values = skillRows(skillId).map(readValue);
  if (!Number.isFinite(values[0]) || values.some((value) => value !== values[0])) {
    throw new Error('Expected one constant skill value across all levels: ' + skillId);
  }
  return values[0];
}

function operatorDraft(id) {
  const row = characterTable[id];
  const displayName = requiredText(text, row.name, id);
  const groups = Object.fromEntries(Object.values(growthTable[id].skillGroupMap).map((group) => [group.skillGroupType, group]));
  const element = elements[row.charTypeId];
  const attackElement = normalAttackElement(text(groups[0].desc), id);
  const generatedSources = new Set();
  const targetBindings = [];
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
  function skillPotentialParams(skillId) {
    if (!skillId) return [];
    return characterPotentials[id].potentialUnlockBundle.flatMap(({ level, potentialEffectId }) => (
      potentialEffects[potentialEffectId].dataList.flatMap(({ skillParamModifier: change }) => {
        if (change?.skillId !== skillId) return [];
        const value = Number(change.paramValue.toFixed(6));
        if (change.paramType === 1 && change.modifyType === 2) {
          const baseCost = constantSkillNumber(skillId, (row) => row.costValue);
          return [`潜能 ${level}：终结技能量消耗 ×${value}（${baseCost} → ${Number((baseCost * value).toFixed(6))}）。`];
        }
        if (change.paramType === 2 && change.modifyType === 1) {
          return [`潜能 ${level}：冷却 ${value < 0 ? '缩短' : '延长'} ${Math.abs(value)} 秒。`];
        }
        changes.needsReview.push({ kind: 'operatorSkillParam', id, skillId, potential: level, change });
        return [];
      })
    ));
  }
  function addSkill(groupType, suffix, definitions, damageElement = element, options = {}) {
    const group = groups[groupType];
    const buttonType = skillButtons[groupType];
    const groupName = requiredText(text, group.name, group.skillGroupId);
    const name = options.displayName ?? (suffix ? groupName + '·' + suffix : groupName);
    const number = options.buttonNumber ?? Object.values(draft.skills).filter((skill) => skill.buttonType === buttonType).length + 1;
    const skillKey = 'skill-' + buttonType + '-' + number;
    if (draft.skills[skillKey]) throw new Error('Duplicate operator button ' + id + ' ' + skillKey);
    const iconUrl = image(folder + group.icon + '.png', group.icon, ['skillicon']);
    const hitMeta = Object.fromEntries(definitions.map((definition, index) => {
      const packet = definition.name || (definitions.length === 1 ? name : '第' + (index + 1) + '段');
      const hitKey = 'hit' + (index + 1);
      generatedSources.add(definition.skillId);
      const keys = definition.displayIndex === undefined
        ? definition.keys.filter(key => skillRows(definition.skillId).every(row => row.blackboard.some(entry => entry.key === key))).slice(0, 1)
        : definition.keys;
      targetBindings.push({ ...definition, keys, skill: skillKey, hitKey });
      return [hitKey, makeHit({ ...definition, publishedOverride: coveredOperators.has(id) }, packet, damageElement, buttonType)];
    }));
    const description = [options.description, ...skillPotentialParams(options.sourceSkillId ?? definitions[0]?.skillId)].filter(Boolean).join(' ');
    draft.skills[skillKey] = { displayName: name, buttonType, iconUrl,
      hitCount: definitions.length, hitMeta, ...(description && { description }) };
  }
  const rawCoefficient = (suffix, keys) => coefficient(id + '_' + suffix, keys);
  const sourceCost = (suffix) => constantSkillNumber(id + '_' + suffix, (row) => row.costValue);
  const sourceField = (suffix, key) => constantSkillNumber(id + '_' + suffix, (row) => blackboard(row)[key]);
  const sourceDisplayNumber = (suffix, label) => constantSkillNumber(id + '_' + suffix, (row) => (
    Number(row.subDescDataList.find((item) => text(item.name) === label)?.desc)
  ));
  const attacks = groups[0].skillIdList.filter((skillId) => /_attack\d+$/.test(skillId));
  if (!attacks.length) throw new Error(id + ' has no recognizable normal attack rows.');
  addSkill(0, '', attacks.map((skillId) => coefficient(skillId, ['display_atk_scale', 'atk_scale'])), attackElement, {
    description: `完整普攻连击，共 ${attacks.length} 段。每段按原表显示的合计倍率计算。`,
  });
  for (const subAttack of groups[0].skillIdList) {
    if (/_power_?attack$/.test(subAttack)) addSkill(0, '处决', [coefficient(subAttack, 'atk_scale')], attackElement, {
      description: '附近有敌人处于失衡状态时按普攻，处决并恢复一定技力。',
    });
    if (/_plunging_attack_end$/.test(subAttack)) addSkill(0, '下落', [coefficient(subAttack, 'atk_scale')], attackElement, {
      description: '在空中按普攻，下落并攻击附近敌人。',
    });
  }

  if (id.endsWith('_jsspsi')) {
    const inkWindow = sourceField('normal_skill', 'duration');
    addSkill(1, '直接伤害', [rawCoefficient('normal_skill', 'atk_scale')], element, {
      description: `消耗 ${sourceCost('normal_skill')} 技力，命中后开始 ${inkWindow} 秒笔意。笔意结束或收笔时，按实际受伤记录结算固定伤害。`,
    });
    addSkill(1, '', [], element, {
      displayName: '起墨',
      description: `河山共影施加笔意后，在该 ${inkWindow} 秒笔意尚未结束时再按战技。消耗 ${sourceCost('normal_skill_1')} 技力，拉出墨魂并且不重置计时。墨魂与本体同时被同一击命中只记一次。`,
    });
    addSkill(1, '', [], element, {
      displayName: '收笔',
      description: `起墨后，在墨魂消失前再按战技。消耗 ${sourceCost('normal_skill_2')} 技力，游戏中提前引爆笔意。工作台在独立的笔意结算动作里选择要记录的命中。`,
    });
    addSkill(1, '', [], element, {
      displayName: '笔意结算',
      description: '工作台占位，0 技力。放到爆发位置后，选择要记录的伤害命中，按祀当前战技等级和潜能计算固定伤害。此动作独立于起墨和收笔。',
    });
    addSkill(3, '基础伤害', [rawCoefficient('combo_skill', 'display_atk_scale')], element, {
      description: '敌人的寒冷或灼热附着被消耗或吸收后可施放。请加挂「成竹在胸·每层附着额外倍率」，填写最高附着层数。',
    });
    addSkill(3, '每层附着追加倍率', [rawCoefficient('combo_skill', 'atk_scale2_1')], element, {
      description: '同一次成竹在胸每层附着的额外倍率。此条保留旧排轴键位，各等级值均来自游戏展示。新排轴使用成竹在胸的计数 Buff。',
    });
    addSkill(2, '墨龙', [rawCoefficient('ultimate_skill', 'display_atk_scale')], element, {
      description: `消耗 ${sourceCost('ultimate_skill')} 终结技能量。使用游戏展示页总倍率，同时给全队寒冷、灼热增幅。`,
    });
    changes.notes.push('祀：连携附着追加由计数 Buff 结算。笔意按用户选中的实际伤害比例结算。');
  }

  if (id.endsWith('_minghe')) {
    const gallopWindow = sourceDisplayNumber('combo_skill', '替换战技持续时间（秒）');
    addSkill(1, '', [rawCoefficient('normalskill_1', 'display_atk_scale')], 'physical', {
      description: `消耗 ${sourceCost('normalskill_1')} 技力，一次施放以展示页物理总倍率计。奔霆由连携技星移开启。`,
    });
    addSkill(1, '奔霆', [rawCoefficient('normalskill_2', 'display_atk_scale')], element, {
      description: `星移施放后 ${gallopWindow} 秒内可按战技施放奔霆，消耗 ${sourceCost('normalskill_2')} 技力。按展示页电磁总倍率计，同时施加导电。`,
    });
    addSkill(3, '', [rawCoefficient('combo_skill', 'display_atk_scale')], element, {
      description: `敌人进入破防状态后可施放，使用展示页电磁总倍率。最后一段附着，战技变为奔霆 ${gallopWindow} 秒。`,
    });
    addSkill(2, '', [{ ...rawCoefficient('ultimate_skill', 'display_atk_scale'), name: '冲刺' },
      { ...rawCoefficient('ultimate_skill', 'atk_scale2'), name: '澄锋' },
      { ...rawCoefficient('ultimate_skill', 'atk_scale3'), name: '坠地' }], element, {
      description: `消耗 ${sourceCost('ultimate_skill')} 终结技能量。一次按键自动完成冲刺、澄锋、坠地，分别按展示页三行倍率计。撞到无法携带的目标可能提前结束冲刺。`,
    });
    changes.notes.push('明河：镇影与奔霆分开；普攻、镇影为物理，其余列出的技能为电磁。特殊导电走异常快照，殷雷引爆和猛击增伤为手动 Buff。');
  }

  if (id.endsWith('_purrche')) {
    const blockWindow = sourceField('normal_skill', 'display_time_1');
    const extendedBlockWindow = sourceField('normal_skill', 'display_time_2');
    addSkill(1, '', [], element, {
      buttonNumber: 2,
      description: `消耗 ${sourceCost('normal_skill')} 技力架盾，立即返还 ${sourceField('normal_skill', 'atb_return_1')}。初始立盾 ${blockWindow} 秒，首次成功格挡后立盾持续 ${extendedBlockWindow} 秒并额外返还 ${sourceField('normal_skill', 'atb_return_2')} 技力。架盾本身无伤害。`,
    });
    addSkill(1, '', [rawCoefficient('normal_skill_counter', 'atk_scale')], 'nature', {
      buttonNumber: 1, displayName: '离我的朋友远点！',
      description: `先施放我没有睡着！架盾，在立盾期间再按战技。消耗 ${sourceCost('normal_skill_counter')} 技力，头槌造成一次自然伤害并施加自然附着。`,
    });
    const comboGift = '主控干员受击后可按连携，礼盒自动随机给出三种结果之一。';
    addSkill(3, '炸弹', [rawCoefficient('combo_skill', 'atk_scale_boom')], 'physical', {
      description: comboGift + '炸弹造成一次物理伤害。',
    });
    addSkill(3, '手工作业', [rawCoefficient('combo_skill', 'display_atk_scale_blackhole')], 'physical', {
      description: comboGift + '手工作业持续吸引并伤害敌人，使用展示页总倍率。',
    });
    addSkill(3, '好吃的点心', [], element, {
      description: comboGift + '好吃的点心额外治疗主控干员，治疗量受技能等级和意志影响。',
    });
    const ultimateGift = `消耗 ${sourceCost('ultimate_skill')} 终结技能量，一次按键打开三个礼盒。此按钮表示单个礼盒结果。`;
    addSkill(2, '炸弹', [rawCoefficient('ultimate_skill', 'atk_scale')], 'physical', {
      description: ultimateGift + '炸弹造成一次物理伤害。',
    });
    addSkill(2, '手工作业', [rawCoefficient('ultimate_skill', 'display_atk_scale_blackhole')], 'physical', {
      description: ultimateGift + '手工作业使用展示页总倍率。',
    });
    addSkill(2, '代言人的特殊赠礼', [rawCoefficient('ultimate_skill', 'atk_scale_ult')], 'physical', {
      description: ultimateGift + '抽到特殊赠礼时造成物理伤害并施加法术脆弱。',
    });
    addSkill(2, '', [], 'physical', {
      sourceSkillId: id + '_ultimate_skill',
      description: `消耗 ${sourceCost('ultimate_skill')} 终结技能量。施放本身无直接倍率。把实际抽到的炸弹、手工作业或特殊赠礼作为额外伤害 Buff 挂到本次施放。`,
    });
    changes.notes.push('噗切娜：保留旧头槌按钮 ID，架盾和头槌分开。连携点心只治疗。新版终结技只放一个施放动作，炸弹、手工作业及特殊赠礼在本次施放用额外伤害 Buff。');
  }

  if (id.endsWith('_sweetpie')) {
    addSkill(1, '基础伤害', [rawCoefficient('normal_skill', 'atk_scale_display')], element, {
      description: `消耗 ${sourceCost('normal_skill')} 技力，蓄力后回收武器并重锤。加挂「“很重地打”·每层热切天性追加」并填写消耗层数，满三层时可手动加挂强制燃烧。`,
    });
    addSkill(1, '每层热切天性追加', [rawCoefficient('normal_skill', 'atk_scale_per_weapon')], element, {
      description: '同一次战技每消耗一层热切天性的条件倍率，最多三层。此条保留旧排轴键位，新排轴使用很重地打的计数 Buff。',
    });
    addSkill(3, '', [rawCoefficient('combo_skill', 'atk_scale')], element, {
      description: '有至少一把武器时，目标被施加自然附着或受到法术爆发伤害后可按连携。一次武器命中后自动触发自然爆发。',
    });
    addSkill(2, '', ['atk_scale', 'atk_scale_2', 'atk_scale_3'].map((key) => rawCoefficient('ultimate_skill', key)), element, {
      description: `消耗 ${sourceCost('ultimate_skill')} 终结技能量，一次按键完成三条自动伤害。拾取掉落的野餐点心后触发治疗和回复技力。`,
    });
    changes.notes.push('小刻：战技和终结技各按一次，战技的两个基础伤害和终结技的三个自动伤害按原表分项，热切天性额外倍率依旧作为条件项。');
  }

  if (!coveredOperators.has(id)) {
    for (const [groupType, group] of Object.entries(groups)) {
      if (Number(groupType) === 0) continue;
      for (const skillId of group.skillIdList) {
        const ranks = skillRows(skillId);
        const row = ranks[0];
        const displayed = displayRows(row, text);
        const values = blackboard(row);
        for (const entry of row.subDescDataList ?? []) {
          const label = plainText(text(entry.name));
          if (/^每.*提高倍率$/.test(label)) {
            changes.needsReview.push({ kind: 'conditionalSkillMultiplier', id, skillId, label,
              values: ranks.map(rank => rank.subDescDataList.find(line => plainText(text(line.name)) === label)?.desc ?? null) });
          }
        }
        const definitions = displayed.length ? displayed.map(line => ({
          skillId, keys: Object.keys(values).filter(key => /^(display_)?atk_scale/.test(key) && ranks.every(rank => {
            const shown = rank.subDescDataList?.[line.index];
            const raw = rank.blackboard.find(entry => entry.key === key)?.value;
            return shown && Math.abs(raw - displayedMultiplier(shown.desc, skillId)) <= 0.00500001;
          })),
          displayIndex: line.index, name: line.name,
        })) : ['display_atk_scale', 'atk_scale'].some(key => typeof values[key] === 'number')
          ? [coefficient(skillId, ['display_atk_scale', 'atk_scale'])]
          : [];
        if (!definitions.length && !zeroDamage[id]?.[skillId]) {
          throw new Error('Missing damage rows for ' + id + ' ' + skillButtons[groupType] + ' ' + skillId + ' (add a reason to zero-damage-allowlist if deliberate)');
        }
        const groupName = requiredText(text, group.name, group.skillGroupId);
        const skillName = plainText(text(row.skillName)) || groupName;
        const sourceDescription = text(row.description) || text(group.desc);
        addSkill(groupType, definitions.length === 0 || skillName !== groupName ? '' : (group.skillIdList.length > 1 ? String(group.skillIdList.indexOf(skillId) + 1) : ''), definitions, element,
          { ...(skillName !== groupName && { displayName: skillName }), sourceSkillId: skillId, description: formatSkillDescription(sourceDescription, values) });
      }
    }
  }
  for (const groupType of [1, 2, 3]) {
    const group = groups[groupType];
    const buttons = Object.values(draft.skills).filter(button => button.buttonType === skillButtons[groupType]);
    if (!buttons.length) throw new Error('Missing ' + skillButtons[groupType] + ' button for ' + id);
    for (const skillId of group.skillIdList) {
      if (generatedSources.has(skillId) || zeroDamage[id]?.[skillId]) continue;
      if (skillRows(skillId).some(row => displayRows(row, text).length)) {
        throw new Error('Unrepresented displayed damage rows for ' + id + ' ' + skillId);
      }
    }
  }
  if (!characterPotentials[id]) throw new Error('Missing CharacterPotentialTable for ' + id);
  if (!coveredOperators.has(id)) {
    const sourceSkills = Object.entries(groups).flatMap(([type, group]) => group.skillIdList.map(skillId => ({ skillId, type: skillButtons[type] })));
    addOperatorBuffs(draft, { growth: growthTable[id], potential: characterPotentials[id], effects: potentialEffects, text, skillRows,
      targetBindings, sourceSkills, recordReview: details => changes.needsReview.push({ operatorId: id, ...details }) });
  }
  return draft;
}

for (const [id, character] of Object.entries(characterTable).sort(([left], [right]) => left.localeCompare(right))) {
  const reason = exclusion('operators', id) ?? (id.startsWith('chr_9000_') ? 'non-playable helper' : null);
  if (reason) { skip('operator', id, text(character.name), reason); continue; }
  const name = requiredText(text, character.name, id);
  const nameExclusion = exclusion('operatorNames', name);
  if (nameExclusion) { skip('operator', id, name, nameExclusion); continue; }
  const existingKey = operators[id] ? id : policy.operatorAliases[id] ?? Object.keys(operators).find(key => operators[key].name === name) ?? id;
  if (operators[existingKey] && !shouldRefresh(id, existingKey)) { skip('operator', id, name, 'already present'); continue; }
  const types = new Set(Object.values(growthTable[id]?.skillGroupMap ?? {}).filter(group => group.skillIdList?.length).map(group => group.skillGroupType));
  if ([0, 1, 2, 3].some(type => !types.has(type))) {
    changes.needsReview.push({ kind: 'operatorSkillGroups', id, name, reason: 'incomplete A/B/E/Q skill groups', missing: [0, 1, 2, 3].filter(type => !types.has(type)).map(type => skillButtons[type]) });
    continue;
  }
  const draft = operatorDraft(id);
  draft.id = existingKey;
  const before = operators[existingKey];
  if (before && !coveredOperators.has(id)) {
    for (const group of ['skill', 'talent', 'potential']) {
      draft.buffs[group].effects = { ...before.buffs?.[group]?.effects, ...draft.buffs[group].effects };
    }
  }
  operators[existingKey] = preserveHistoricalRecord(before, draft, existingKey);
  changes.operators.push({ id: existingKey, name: draft.name, sourceId: id, skills: Object.values(draft.skills).map(({ displayName }) => displayName) });
}


function writeJson(name, value) {
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, name), JSON.stringify(value, null, 2) + '\n');
}

const newOverrides = changes.operators.filter(({ sourceId, id }) => id === sourceId && coveredOperators.has(id)).map(({ id }) => id);
if (newOverrides.length) {
  applyAke039OperatorBuffs(archive, tableDirectory, newOverrides);
  for (const id of newOverrides) {
    const current = operators[id];
    const previous = baseline.storage.local['def.operator-editor.library.v1'][id];
    if (!previous) continue;
    for (const group of ['skill', 'talent', 'potential']) {
      current.buffs[group].effects = { ...previous.buffs?.[group]?.effects, ...current.buffs[group].effects };
    }
  }
}
if (options['apply-legacy-skill-corrections']) {
  changes.legacySkills = applyLegacySkillStages(archive, skills);
  if (operators.luoxi) addLegacyLayerBuffs(operators);
}
const arrowfieldAsset = path.join(options.execution ?? path.join(tableDirectory, 'execution'), 'SkillData', `${typhoeaArrowfield.execution}.json`);
if (operators[typhoeaArrowfield.operator] && (options.execution || fs.existsSync(arrowfieldAsset) ||
    changes.operators.some(entry => entry.id === typhoeaArrowfield.operator))) {
  applyTyphoeaArrowfieldCorrection(archive, skills, readJson(arrowfieldAsset));
  changes.corrections.push({ id: typhoeaArrowfield.operator, effectId: typhoeaArrowfield.effect });
}

const corrections = readJson(new URL('./data/ake-corrections.json', import.meta.url));
function correctionValue(selector) {
  const source = potentialEffects[selector.effect]?.dataList ?? [];
  if (selector.attribute !== undefined) return source.find(row => row.attrModifier?.attrType === selector.attribute)?.attrModifier.attrValue;
  if (selector.modifier) return source.find(row => row.skillBbModifier?.bbKey === selector.modifier)?.skillBbModifier.floatValue;
  if (selector.blackboard) return source.flatMap(row => [...(row.attachSkill?.blackboard ?? []), ...(row.attachBuff?.blackboard ?? [])])
    .find(row => row.key === selector.blackboard)?.value;
}
for (const correction of corrections) {
  const draft = operators[correction.operatorId] ?? Object.values(operators).find(row => row.name === correction.operatorName);
  const group = draft?.buffs?.[correction.group]?.effects;
  if (!group || group[correction.effectId]) continue;
  const value = correctionValue(correction.value);
  const cap = correction.maxStacks && correctionValue(correction.maxStacks);
  const duration = correction.duration && correctionValue(correction.duration);
  if (!Number.isFinite(value) || (correction.maxStacks && !Number.isFinite(cap)) || (correction.duration && !Number.isFinite(duration))) {
    changes.needsReview.push({ kind: 'tableCorrection', id: draft.id, effectId: correction.effectId, reason: 'original field unavailable' });
    continue;
  }
  group[correction.effectId] = { schemaVersion: 2, effectKind: 'modifier', valueMode: 'fixed',
    effectId: correction.effectId, name: correction.name, category: correction.category, type: correction.type,
    unit: correction.unit, value: tidy(value), ...(cap && { maxStacks: cap }),
    description: correction.description.replace('{duration}', String(duration)),
  };
  changes.corrections.push({ id: draft.id, effectId: correction.effectId });
}
const unknownRefresh = [...refresh].filter(key => !refreshed.has(key));
if (unknownRefresh.length) throw new Error('Refresh IDs not found in input or excluded: ' + unknownRefresh.join(', '));
const archiveName = 'share-data-ake-' + sourceRelease.gameVersion + '.json';
if (isDeepStrictEqual(archive, baseline)) {
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, archiveName), baselineBytes);
} else {
  archive.id = 'ake-' + sourceRelease.id.replace('@', '-');
  archive.createdAt = new Date(sourceRelease.publishedAt).toISOString();
  archive.exportedAt = archive.createdAt;
  writeJson(archiveName, archive);
}
writeJson('image-plan.json', imagePlan);
writeJson('changes.json', changes);
console.log(JSON.stringify({
  operators: Object.keys(operators).length,
  weapons: Object.keys(weapons).length,
  newEquipment: changes.equipment.length,
  newImages: Object.keys(imagePlan).length,
}));
