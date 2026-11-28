import fs from 'node:fs';
import path from 'node:path';

const skillLevels = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'];
const attributeLevels = [1, 20, 40, 60, 80, 90];
const attributeFields = { hp: 1, atk: 2, strength: 39, agility: 40, intelligence: 41, will: 42 };
const groupBySourceType = ['A', 'B', 'Q', 'E'];
const publicGroups = { NormalAttack: 'A', NormalSkill: 'B', ComboSkill: 'E', UltimateSkill: 'Q' };
// This execution skill repeats the visible headbutt row on Purrche's shield skill.
const duplicatedExecutionRows = new Set(['chr_0038_purrche_normal_skill_counter']);
const isDamageCaption = name => /伤害倍率|^普攻.+倍率$|^(?:处决|下落)攻击倍率$|^每消耗或吸收.+提高倍率$/.test(name);

export function readAkeJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''), (_key, value, context) => {
    if (typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context.source)) return context.source;
    return value;
  });
}

function coefficient(label, value) {
  const match = /^(-?\d+(?:\.\d+)?)\s*[%％]$/.exec(String(value).trim());
  if (!match) throw new Error(`${label} 不是有效的倍率显示：${value}`);
  return Number(match[1]) / 100;
}

function sourceRows(table, translate, skillId) {
  const patches = table[skillId]?.SkillPatchDataBundle;
  if (!patches?.length) return [];
  const byLevel = new Map(patches.map(patch => [patch.level, patch]));
  const levelOne = byLevel.get(1);
  if (!levelOne) throw new Error(`${skillId} 缺少 1 级技能资料`);
  const captions = levelOne.subDescDataList.flatMap(({ name }, index) => {
    const display = translate(name);
    return isDamageCaption(display) ? [{ index, display }] : [];
  });
  const orderedLevels = skillLevels.map((_, i) => byLevel.get(i + 1));
  if (captions.length) {
    return captions.map(({ index, display }) => ({ label: display, source: skillId, values: orderedLevels.map((entry, i) => {
      const cell = entry?.subDescDataList[index];
      if (!cell || translate(cell.name) !== display) throw new Error(`${skillId}.${display} 缺少 ${skillLevels[i]} 展示行`);
      return coefficient(`${skillId}.${display}.${skillLevels[i]}`, cell.desc);
    }) }));
  }
  if (duplicatedExecutionRows.has(skillId)) return [];
  const key = ['display_atk_scale', 'atk_scale'].find(name => levelOne.blackboard.some(entry => entry.key === name));
  if (!key) return [];
  return [{ label: key, source: skillId, values: orderedLevels.map((entry, i) => {
    const raw = entry?.blackboard.find(item => item.key === key)?.value;
    if (!Number.isFinite(raw)) throw new Error(`${skillId}.${key} 缺少 ${skillLevels[i]} 原表倍率`);
    return Math.round(raw * 10_000) / 10_000;
  }) }];
}

function rawSkillRows(directory) {
  const table = readAkeJson(path.join(directory, 'SkillPatchTable.json'));
  const growth = readAkeJson(path.join(directory, 'CharGrowthTable.json'));
  const text = readAkeJson(path.join(directory, 'I18nTextTable_CN.json'));
  const translate = reference => text[String(reference?.id)] || reference?.text || '';
  return (id) => Object.fromEntries(Object.values(growth[id]?.skillGroupMap ?? {}).flatMap(group => {
    const type = groupBySourceType[group.skillGroupType];
    if (!type) return [];
    const ids = type === 'A' ? group.skillIdList.filter(skillId => /_attack\d+$|_power_?attack$|_plunging_attack_end$/.test(skillId)) : group.skillIdList;
    return [[type, ids.flatMap(skillId => sourceRows(table, translate, skillId))]];
  }));
}

function readPublicSnapshots(directory) {
  const snapshots = new Map();
  for (const filename of fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort()) {
    const snapshot = readAkeJson(path.join(directory, filename));
    if (!Array.isArray(snapshot.skills)) continue;
    const groups = {};
    let operatorId;
    for (const { id, rows } of snapshot.skills) {
      const match = /^(chr_[\w]+)_(NormalAttack|NormalSkill|ComboSkill|UltimateSkill)(?::|$)/.exec(id);
      if (!match || !Array.isArray(rows)) throw new Error(`公开展示页快照技能组格式错误：${filename} ${id}`);
      if (operatorId && operatorId !== match[1]) throw new Error(`同一快照出现多个干员：${filename}`);
      operatorId = match[1];
      const type = publicGroups[match[2]];
      if (groups[type]) throw new Error(`公开快照的 ${type} 技能组重复：${filename}`);
      groups[type] = rows.flatMap(([label, ...values]) => isDamageCaption(label) ? [{
        label, source: id, values: values.map((value, i) => coefficient(`${filename}.${label}.${skillLevels[i]}`, value)),
      }] : []);
    }
    if (operatorId) {
      if (snapshots.has(operatorId)) throw new Error(`同一干员出现多个公开页快照：${operatorId}`);
      snapshots.set(operatorId, groups);
    }
  }
  if (!snapshots.size) throw new Error(`没有找到公开展示页快照：${directory}`);
  return snapshots;
}

function orderedHits(skills, type) {
  return Object.entries(skills ?? {}).filter(([, skill]) => skill.buttonType === type)
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .flatMap(([skillId, skill]) => Object.entries(skill.hitMeta ?? {})
      .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
      .map(([hitId, hit]) => ({ skillId, hitId, hit, skillName: skill.displayName })));
}

function takeMatchingHit(available, type, label) {
  const attack = type === 'A' && /^(处决|下落)攻击倍率/.exec(label);
  const position = attack ? available.findIndex(hit => hit.skillName?.endsWith(attack[1])) : 0;
  return position < 0 ? undefined : available.splice(position, 1)[0];
}

function auditSkillGroups(operator, groups, version, issues) {
  const rows = [];
  for (const type of groupBySourceType) {
    const available = orderedHits(operator.skills, type);
    const expected = groups?.[type];
    const field = `${operator.id}.${type}`;
    if (!expected) {
      issues.push({ field, message: `${version} 缺少技能组` });
      continue;
    }
    const actions = Object.values(operator.skills ?? {}).filter(skill => skill.buttonType === type);
    if (!actions.length || actions.some(skill => typeof skill.displayName !== 'string' || !skill.displayName.trim()
      || skill.hitCount !== Object.keys(skill.hitMeta ?? {}).length)) {
      issues.push({ field, message: '技能按钮缺失、名称为空或 hitCount 不匹配' });
    }
    if (expected.length !== available.length) issues.push({ field, expected: expected.length, actual: available.length, message: '倍率行数不匹配' });
    for (const row of expected) {
      const assigned = takeMatchingHit(available, type, row.label);
      const { skillId, hitId, hit } = assigned ?? {};
      if (row.values.length !== skillLevels.length || !assigned) {
        issues.push({ field, label: row.label, message: '缺少技能命中或 12 档展示倍率' });
      }
      const values = {};
      for (const [index, level] of skillLevels.entries()) {
        const expectedValue = row.values[index];
        const actual = hit?.levels?.[level];
        values[level] = { expected: expectedValue ?? null, actual: actual ?? null };
        if (!Number.isFinite(expectedValue) || actual !== expectedValue) {
          issues.push({ field, skillId, hitId, level, label: row.label, expected: expectedValue ?? null, actual: actual ?? null });
        }
      }
      rows.push({ type, source: row.source, label: row.label, skillId, hitId, values });
    }
  }
  return rows;
}

function auditAttributes(operator, source, issues) {
  const byLevel = new Map((source?.attributes ?? []).map(({ Attribute }) => {
    const values = new Map(Attribute.attrs.map(({ attrType, attrValue }) => [attrType, attrValue]));
    return [values.get(0), values];
  }));
  return attributeLevels.flatMap(level => Object.entries(attributeFields).map(([key, type]) => {
    const raw = byLevel.get(level)?.get(type);
    const expected = Number.isFinite(raw) ? Math.floor(raw) : null;
    const actual = operator.attributes?.[key]?.[`level${level}`] ?? null;
    const result = { level, key, raw: raw ?? null, expected, actual };
    if (expected === null || actual !== expected) issues.push({ field: `${operator.id}.attributes`, ...result });
    return result;
  }));
}

export function auditOperatorValues({ operators, akeDirectory, publicPagesDirectory, requestedOperatorIds, allowRawOnly }) {
  const source = readAkeJson(path.join(akeDirectory, 'CharacterTable.json'));
  const manifest = readAkeJson(path.join(akeDirectory, 'manifest.json'));
  if (!manifest.latest) throw new Error('AKE 原表清单没有 latest 版本');
  const publicSnapshots = publicPagesDirectory ? readPublicSnapshots(publicPagesDirectory) : undefined;
  const findRawRows = rawSkillRows(akeDirectory);
  const ids = requestedOperatorIds ?? [...(publicSnapshots?.keys() ?? [])];
  const issues = [];
  const results = {};
  for (const entry of ids) {
    const { id, sourceId = id } = typeof entry === 'string' ? { id: entry } : entry;
    if (!operators[id] || !source[sourceId]) {
      issues.push({ field: id, sourceId, message: '找不到干员资料或原表' });
      continue;
    }
    const snapshot = publicSnapshots?.get(sourceId);
    const groups = snapshot ?? (!publicSnapshots || allowRawOnly ? findRawRows(sourceId) : undefined);
    const skills = auditSkillGroups(operators[id], groups, manifest.latest, issues);
    if (snapshot) {
      const rawIssues = [];
      auditSkillGroups(operators[id], findRawRows(sourceId), manifest.latest, rawIssues);
      issues.push(...rawIssues.map(issue => ({ ...issue, source: 'skill-patch-display-rows' })));
    }
    results[id] = {
      name: operators[id].name,
      sourceId,
      skills,
      attributes: auditAttributes(operators[id], source[sourceId], issues),
    };
  }
  if (!ids.length && !allowRawOnly) issues.push({ field: 'operators', message: '没有选中待审计的干员' });
  const counts = Object.values(results).reduce((current, result) => ({
    operators: current.operators + 1,
    skillRows: current.skillRows + result.skills.length,
    skillValues: current.skillValues + result.skills.length * skillLevels.length,
    attributes: current.attributes + result.attributes.length,
  }), { operators: 0, skillRows: 0, skillValues: 0, attributes: 0 });
  return { version: manifest.latest, source: publicSnapshots ? 'public-page-snapshots' : 'skill-patch-display-rows', counts, results, issues };
}
