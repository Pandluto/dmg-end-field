import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { effectFields as fieldsInOrder, requiredEffectFields as required, extractCodes, readEquipmentSlots, findSkillTable, findEffectBlocks } from './effect-knowledge-format.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const defaultDocs = path.join(root, 'docs/agents/workbench-computer-use');
const { values } = parseArgs({ options: {
  ake: { type: 'string' },
  execution: { type: 'string' },
  catalog: { type: 'string', default: path.join(root, 'public/data/default-local-data.json') },
  docs: { type: 'string', default: defaultDocs },
  help: { type: 'boolean' },
} });
if (values.help) {
  console.log('npm run check:effect-knowledge -- --ake <AKE 原表目录> [--execution <执行数据目录>] [--catalog <正式 Share Data JSON>] [--docs <知识库目录>]');
  process.exit(0);
}
if (!values.ake) throw new Error('请用 --ake 指定待核版本的本地原表目录。');

const numberFields = ['效果', '条件', '持续和层数', '内置冷却', '消耗'];
const tableNames = new Set(['SkillPatchTable', 'PotentialTalentEffectTable', 'EquipSuitTable', 'BuffData', 'SkillData', 'EquipTable']);
const tableCache = new Map();
const issues = [];
const pending = [];
const workbenchDifferences = [];
const stats = { pages: 0, effects: 0, skillRows: 0, sourceKeys: 0, numericValues: 0, buttons: 0, gearPieces: 0, loadouts: 0 };
const read = file => fs.readFile(file, 'utf8');
const readJson = async file => JSON.parse((await read(file)).replace(/^\uFEFF/, ''));
const sourceComments = value => [...value.matchAll(/<!-- src: ([^\n]+?) -->/g)].map(match => match[1]);
const splitSources = value => value.split(' · ');
const withIssue = async (location, code, fn) => {
  try {
    await fn();
  } catch (error) {
    issues.push({ ...location, code, message: error.message });
  }
};
const getTable = name => {
  if (!tableCache.has(name)) tableCache.set(name, readJson(path.join(values.ake, name + '.json')));
  return tableCache.get(name);
};

function asNumber(str) {
  const clean = str.trim().replaceAll(',', '');
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)%?$/.test(clean)) throw new Error('无法读成数值：' + str);
  return clean.endsWith('%') ? Number(clean.slice(0, -1)) / 100 : Number(clean);
}

function assertEqualNumbers(claimed, actual) {
  if (actual.length !== claimed.length || actual.some((n, i) =>
    !Number.isFinite(n) || Math.abs(n - claimed[i]) > Math.max(6e-7, Math.abs(n) * 1e-6))) {
    throw new Error('页面 ' + JSON.stringify(claimed) + '，原表 ' + JSON.stringify(actual));
  }
  stats.numericValues += claimed.length;
}

async function readSource(ref, prefix) {
  const match = /^([A-Za-z]+):([\w-]+)(?:@(\d+|\*))?#([\w.]+)$/.exec(ref);
  if (!match || !tableNames.has(match[1])) throw new Error('无法识别的原键：' + ref);
  const [, table, id, grade, field] = match;
  const rowId = prefix && id.startsWith('_') ? prefix + id : id;
  const isExecution = table === 'BuffData' || table === 'SkillData';
  const row = isExecution ? await readJson(path.join(values.execution ?? path.join(values.ake, 'execution'), table, rowId + '.json'))
    : (await getTable(table))[rowId];
  if (!row) throw new Error('原表中没有行：' + ref);
  let out;
  if (isExecution) {
    out = [field.startsWith('bb.') ? row.blackboard?.find(item => item.key === field.slice(3))?.valueDouble
      : field.split('.').reduce((entry, key) => entry?.[key], row)];
  } else if (table === 'SkillPatchTable') {
    const levels = row.SkillPatchDataBundle.filter(v => grade === '*' || v.level === Number(grade)).sort((a, b) => a.level - b.level);
    out = levels.map(level => field.startsWith('display.')
      ? level.subDescDataList?.[Number(field.slice(8))]?.desc
      : level.blackboard.find(v => v.key === field)?.value);
  } else if (table === 'PotentialTalentEffectTable') {
    const [kind, key, target] = field.split('.');
    if (kind === 'attachBuff' || kind === 'attachSkill') {
      out = row.dataList.filter(v => !target || [v[kind]?.buffId, v[kind]?.skillId].includes(target))
        .flatMap(v => v[kind]?.blackboard?.filter(v => v.key === key).map(v => v.value) ?? []);
    } else if (kind === 'attrModifier') {
      out = row.dataList.filter(v => v.attrModifier?.attrType === Number(key)).map(v => v.attrModifier.attrValue);
    } else if (kind === 'skillBbModifier') {
      out = row.dataList.filter(v => v.skillBbModifier?.bbKey === key && (!target || v.skillBbModifier.skillId === target))
        .map(v => v.skillBbModifier.floatValue);
    } else if (kind === 'skillParamModifier' && key === 'paramValue') {
      out = row.dataList.filter(v => v.skillParamModifier?.skillId).map(v => v.skillParamModifier.paramValue);
    }
  } else if (field === 'equipCnt') {
    out = row.list.map(v => v.equipCnt);
  } else if (table === 'EquipTable') {
    out = [field.split('.').reduce((entry, key) => entry?.[key], row)];
  }
  if (!out?.length || out.some(v => v === undefined)) throw new Error('原表中没有字段或档位：' + ref);
  stats.sourceKeys++;
  return table === 'PotentialTalentEffectTable' ? [...new Set(out)] : out;
}

async function evaluateSource(expression, prefix) {
  const tokens = expression.match(/[^\s(),]+|[(),]/g) ?? [];
  let i = 0;
  async function atom() {
    const token = tokens[i++];
    if (!token) throw new Error('原键表达式缺项');
    if (tokens[i] !== '(') {
      if (!token.includes('#')) return [asNumber(token)];
      return (await readSource(token, prefix)).map(value => typeof value === 'number' ? value
        : asNumber(String(value).replace(/<[^>]+>/g, '').replace(/秒$/, '').trim()));
    }
    i++;
    const flat = [...await atom()];
    while (tokens[i] === ',') {
      i++;
      flat.push(...await atom());
    }
    if (tokens[i++] !== ')') throw new Error('原键表达式括号不完整');
    if (token === 'list') return flat;
    if (token === 'sum') return [flat.reduce((a, b) => a + b, 0)];
    if (token === 'mul') return [flat.reduce((a, b) => a * b, 1)];
    if (token === 'min') return [Math.min(...flat)];
    if (token === 'max') return [Math.max(...flat)];
    if (token === 'div' && flat.length === 2) return [flat[0] / flat[1]];
    if (token === 'sub' && flat.length === 2) return [flat[0] - flat[1]];
    throw new Error('不支持的原键表达式：' + token);
  }
  const result = await atom();
  if (i !== tokens.length || result.some(v => !Number.isFinite(v))) throw new Error('无效的原键表达式：' + expression);
  return result;
}

const catalog = (await readJson(values.catalog)).storage?.local;
const officialLibraries = ['def.operator-editor.library.v1','def.weapon-sheet.library.v1','def.equipment-sheet.library.v1'];
const names = new Set();
function collectNames(value) {
  if (!value || typeof value !== 'object') return;
  for (const key of ['name', 'displayName']) if (typeof value[key] === 'string') names.add(value[key].trim());
  for (const entry of Object.values(value)) if (typeof entry === 'object') collectNames(entry);
}
for (const key of officialLibraries) {
  if (!catalog?.[key]) throw new Error('正式资料缺少目录：' + key);
  collectNames(catalog[key]);
}
const supplementalSkillBuffs = await readJson(path.join(root, 'src/core/data/publishedOperatorSkillBuffs.json'));
for (const [id, buffs] of Object.entries(supplementalSkillBuffs)) {
  const operator = catalog[officialLibraries[0]][id];
  if (!operator) continue;
  for (const [effectId, effect] of Object.entries(buffs)) {
    if (!operator.buffs?.skill?.effects?.[effectId]) collectNames(effect);
  }
}
const operators = new Map(Object.values(catalog[officialLibraries[0]]).map(operator => [operator.name, operator]));
const equipmentByName = new Map(Object.values(catalog[officialLibraries[2]].gearSets)
  .flatMap(set => Object.values(set.equipments).map(piece => [piece.name, piece])));
const anomalyUi = await Promise.all([
  read(path.join(root, 'src/components/CanvasBoard/SkillButtonAnomalyPanels.tsx')),
  read(path.join(root, 'src/core/services/anomalyStateBuffs.ts')),
]);

function auditButtons(location, buttons) {
  for (const item of buttons) {
    const name = item.replace(/^界面:/, '');
    const inUi = anomalyUi.some(source => source.includes('>' + name + '<') || source.includes("'" + name + "'"));
    const exists = inUi || (item === name && names.has(name));
    if (exists) stats.buttons++;
    else issues.push({ ...location, code: 'missing-button', message: name });
  }
}

async function auditEffect(location, heading, lines, prefix) {
  const fields = new Map();
  for (const line of lines) {
    const match = /^- ([^：]+)：(.+)$/.exec(line);
    if (!match) continue;
    if (!fieldsInOrder.includes(match[1]) || fields.has(match[1])) {
      issues.push({ ...location, code: 'invalid-field', message: match[1] });
    }
    fields.set(match[1], match[2].trim());
  }
  const missing = required.filter(field => !fields.get(field));
  if (missing.length) issues.push({ ...location, code: 'missing-field', message: missing.join('、') });
  const certainty = fields.get('可信度') ?? '';
  if (!/^(?:已核对|视频佐证|推断|待实测)(?:$|[。 ·])/.test(certainty)) {
    issues.push({ ...location, code: 'certainty', message: certainty });
  }
  if (certainty.startsWith('视频佐证') && (!/《.+》/.test(certainty) || !/\d{1,2}:\d{2}/.test(certainty))) {
    issues.push({ ...location, code: 'video-evidence', message: '请填写期名和时间点。' });
  }
  if (certainty.startsWith('推断') && certainty.length <= 3) {
    issues.push({ ...location, code: 'inference-evidence', message: '请填写推断所用的证据。' });
  }
  const known = new Set();
  const comments = sourceComments(lines.join('\n'));
  if (comments.length !== 1) {
    issues.push({ ...location, code: 'missing-key', message: '缺少可追溯的原表键。' });
  }
  const source = splitSources(comments[0] ?? '').filter(Boolean);
  for (const rule of source) {
    await withIssue(location, 'source-or-number', async () => {
      const [target, expression, ...rest] = rule.split('=');
      if (!expression || rest.length || known.has(target)) throw new Error('无效或重复核验项：' + rule);
      known.add(target);
      if (target === '存在' || /^存在\.\d+$/.test(target)) {
        await readSource(expression, prefix);
        return;
      }
      const actual = await evaluateSource(expression, prefix);
      const field = /^(.+)\.([1-9]\d*)$/.exec(target);
      const group = field && extractCodes(fields.get(field[1]) ?? '')[Number(field[2]) - 1];
      if (!group) throw new Error('页面缺少标签对应的数字组：' + target);
      assertEqualNumbers(group.split(/\s*\/\s*/).map(asNumber), actual);
    });
  }
  for (const field of numberFields) {
    const claims = extractCodes(fields.get(field) ?? '');
    for (const index of claims.keys()) {
      if (!known.has(field + '.' + (index + 1))) {
        issues.push({ ...location, code: 'unchecked-number', message: field + '.' + (index + 1) });
      }
    }
  }
  const buttons = extractCodes(fields.get('工作台') ?? '');
  if (!buttons.length && !/面板|说明|待实测/.test(fields.get('工作台') ?? '')) {
    issues.push({ ...location, code: 'missing-button', message: '声明按钮、面板或说明落点。' });
  }
  auditButtons(location, buttons);
  const unknown = fieldsInOrder.filter(field => fields.get(field)?.includes('待实测'));
  if (unknown.length) pending.push({ ...location, title: heading, fields: unknown });
}

async function auditSkillRows(file, text, prefix) {
  const section = findSkillTable(text);
  if (!section) {
    if (text.includes('<!-- skill-rows -->')) issues.push({file, code: 'invalid-skill-table', message: '技能表缺少结束标记。'});
    return;
  }
  const operator = operators.get(path.basename(file, '.md'));
  for (const line of section.split('\n').filter(line => line.startsWith('|'))) {
    const [action, valuesCell, buttons, note, ...rest] = line.slice(1, -1).split('|').map(cell => cell.trim());
    if (action === '技能' || /^-+$/.test(action)) continue;
    const location = {file, effect: action};
    stats.skillRows++;
    await withIssue(location, 'skill-row', async () => {
      if (note === undefined || rest.length) throw new Error('技能行应有四列');
      const groups = extractCodes(valuesCell);
      const comments = sourceComments(valuesCell);
      const refs = splitSources(comments[0] ?? '').filter(Boolean);
      if (comments.length !== Number(groups.length > 0) || groups.length !== refs.length
        || (!groups.length && !/待实测|无直伤|无匹配/.test(note))) {
        throw new Error('数值组与原键不对应');
      }
      for (const [i, group] of groups.entries()) {
        assertEqualNumbers(group.split(/\s*\/\s*/).map(asNumber), await evaluateSource(refs[i], prefix));
      }
      const listed = extractCodes(buttons);
      if (!listed.length) throw new Error('请填写工作台按钮');
      auditButtons(location, listed);
      const actionType = /^([ABEQ]) /.exec(action)?.[1];
      const formal = Object.values(operator?.skills ?? {}).filter(item => item.buttonType === actionType && item.displayName === listed[0]);
      const documentValues = groups[0]?.split(/\s*\/\s*/).map(asNumber);
      if (formal.length && documentValues) {
        const variants = formal.map(item => Object.values(item.hitMeta ?? {}).map(hit => hit.levels?.M3).filter(Number.isFinite));
        const matches = variants.some(hitValues => documentValues.length === hitValues.length
          && documentValues.every((value, i) => Math.abs(value - hitValues[i]) <= 0.00001));
        if (!matches) {
          workbenchDifferences.push({ ...location, original: documentValues, catalog: variants.length === 1 ? variants[0] : variants, note });
        }
      }
    });
  }
}

async function auditGear(file, text) {
  const location = { file, effect: '单件面板词条' };
  const tag = /<!-- gear-items: ([\w-]+) -->/.exec(text);
  if (!tag) return;
  await withIssue(location, 'gear-source', async () => {
    const [, setId] = tag;
    const equipment = await getTable('EquipTable');
    const isScattered = setId === 'scattered';
    const source = isScattered ? Object.keys(equipment) : (await getTable('EquipSuitTable'))[setId]?.equipList;
    if (!source?.length) throw new Error('套装没有装备清单：' + setId);
    const rows = [...text.matchAll(/^\|([^|]+)\|\s*([\d.]+)\s*\|([^|]+)\|([^|]+)\|([^|]+)\|\s*$/gm)];
    const found = new Set();
    for (const [, nameCell, defense, ...entries] of rows) {
      const gearSource = /<!-- gear-src: ([\w-]+) -->$/.exec(nameCell.trim());
      const suffix = gearSource?.[1];
      const name = nameCell.slice(0, gearSource ? nameCell.indexOf(gearSource[0]) : undefined).trim();
      const id = source.includes(suffix) ? suffix : source.find(key => key.endsWith('_' + suffix));
      const piece = equipment[id];
      if (!piece || found.has(id) || !names.has(name)) throw new Error('装备来源、名称或重复行：' + name);
      found.add(id);
      stats.gearPieces++;
      assertEqualNumbers([Number(defense)], [piece.displayBaseAttrModifier.attrValue]);
      for (const [index, cell] of entries.entries()) {
        const attr = piece.displayAttrModifiers[index];
        if (!attr && cell.trim() === '—') continue;
        if (!attr) throw new Error('装备词条不存在：' + name.trim());
        const isPercent = cell.includes('%');
        const actual = [...cell.matchAll(/\d+(?:\.\d+)?/g)].map(m => asNumber(m[0] + (isPercent ? '%' : '')));
        const values = [attr.attrValue, ...attr.enhancedAttrValues];
        if (attr.compositeAttr === 'AllDamageTakenScalar') {
          if (!/^受到伤害为原伤害的 .+，等效减免 .+$/.test(cell.trim())) throw new Error(`${name} 缺少承伤和等效减免口径。`);
          assertEqualNumbers(actual, [...values, ...values.map(value => 1 - value)]);
        } else {
          assertEqualNumbers(actual, values);
        }
      }
    }
    if (!found.size || (!isScattered && found.size !== source.length)) throw new Error('单件列表数量与原表不符');
  });
}

async function auditLoadout(file, text) {
  if (!/^## 常用配置$/m.test(text)) return;
  await withIssue({ file, effect: '常用配置' }, 'loadout-equipment', () => {
    const parts = { armor: '护甲', accessory1: '配件', accessory2: '配件', glove: '护手' };
    for (const { slot, name, levels } of readEquipmentSlots(text, file)) {
      const piece = equipmentByName.get(name);
      if (piece?.part !== parts[slot]) throw new Error(`${name} 不能放在 ${slot} 槽。`);
      if (levels.length !== Object.keys(piece.effects).length) throw new Error(`${name} 的强化档数与装备词条数不符。`);
    }
    stats.loadouts++;
  });
}

const docs = path.resolve(values.docs);
const ids = new Set();
for (const folder of ['operators', 'weapons', 'gear-sets']) {
  const dir = path.join(docs, folder);
  for (const name of (await fs.readdir(dir)).sort()) {
    if (!name.endsWith('.md')) continue;
    const file = path.join(folder, name).replaceAll('\\', '/');
    const text = (await read(path.join(dir, name))).replace(/\r\n/g, '\n');
    if (!text.includes('<!-- effect-knowledge:v1 -->')) continue;
    const prefix = /<!-- ake-prefix: ([\w-]+) -->/.exec(text)?.[1];
    stats.pages++;
    const blocks = findEffectBlocks(text);
    if (!blocks.length && !text.includes('<!-- skill-rows -->') && !text.includes('<!-- gear-items:')) {
      issues.push({ file, code: 'empty-page', message: '没有可核验的条目。' });
    }
    if (blocks.length !== [...text.matchAll(/<!-- effect:/g)].length) {
      issues.push({ file, code: 'invalid-effect-marker', message: '效果标识应紧跟三级标题，且仅含小写字母、数字、点和连字符。' });
    }
    for (const [, title, effect, body] of blocks) {
      const location = { file, effect };
      if (ids.has(effect)) issues.push({ ...location, code: 'duplicate-effect', message: title });
      ids.add(effect);
      stats.effects++;
      await auditEffect(location, title, body.split('\n'), prefix);
    }
    await auditSkillRows(file, text, prefix);
    await auditGear(file, text);
    if (folder === 'operators') await auditLoadout(file, text);
    if (!/^## 待实测清单\s*$/m.test(text)) {
      issues.push({file, code: 'missing-pending-summary', message: '请在页尾汇总待实测。'});
    }
  }
}
if (!stats.effects) issues.push({ code: 'empty-audit', message: '没有读取到效果条目。' });
const fetchReport = await readJson(path.join(values.ake, 'fetch-report.json')).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return undefined;
});
console.log(JSON.stringify({ ok: issues.length === 0, akeVersion: fetchReport?.version ?? path.basename(values.ake), ...stats, issues, workbenchDifferences, pending }, null, 2));
if (issues.length) process.exitCode = 1;
