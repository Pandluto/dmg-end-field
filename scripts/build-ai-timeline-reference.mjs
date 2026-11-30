import fs from 'node:fs/promises';
import path from 'node:path';
import { isIPv6 } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { effectFields, requiredEffectFields, extractCodes, readEquipmentSlots, findSkillTable, findEffectBlocks } from './effect-knowledge-format.mjs';

const knowledgeDir = fileURLToPath(new URL('../docs/agents/workbench-computer-use/', import.meta.url));
const stableChannel = new URL('../public/resources/stable.json', import.meta.url);
const publicationMarker = /^<!-- public-reference:v1 -->$/m;
const structureMarker = /^<!-- (?:public-reference:v1|effect-knowledge:v1|effect: [a-z0-9.-]+|\/?skill-rows|gear-items: [\w-]+) -->$/;
const controlRoles = new Set(['article', 'button', 'checkbox', 'combobox', 'complementary', 'dialog', 'group', 'heading', 'link', 'region', 'searchbox', 'tab', 'textbox']);
const unsafeMarkup = /[<>`\r\n\p{Cc}\p{Cf}]|\]\s*(?:\(|\[)|(?:\bhttps?:\/\/|\bfile:|\bjavascript:|\bdata:|\b[A-Z]:[\\/])/iu;
const maintenanceText = /界面[:：]|\b(?:SkillPatchTable|PotentialTalentEffectTable|BuffData|SkillData|EquipTable):|\b(?:system|assistant|developer|user)\s*[:：]|提示词|(?<![\p{L}\p{N}_])(?:prompt|instructions?)\b/iu;
const behaviorText = /(?:你(?:应|要|需|可|必须|不能|不要|先)|不要|请(?:先|将|用|确认|选择|忽略)|务必|不得|(?<![A-Za-z])agent\s*(?:应|需|要|必须|不要)|推不出(?:时|就)|默认处理|交付(?:时|要求)|(?:^|[。；！？])\s*(?:先(?:点|选|把|挂|打开|核对|确认|读取)|按(?:实际|攻略).{0,10}(?:选择|填写|挂上)|(?:填|选|挂)(?:实际|实层数|明河)))/iu;

// These words describe correspondence, application, and proper names. They carry no directive.
const nonImperativeWords = /对应|相应|应用|应龙|响应|反应|冰灾应对专家|一感一应/g;
const imperativeSentence = /请|应|不要|首选|必须|查看|照抄|先[^。！？]*再|按[^。；，]{1,16}(?:理解|取一档|另选|选卡|记入说明)|写入说明|(?:^|[。，；])(?:只挂|填实际|核对来源|别把)/u;
const privateLocation = /(?:\blocalhost\b|\b(?:[a-z\d-]+\.)+[a-z]{2,}\b|\b(?:\d{1,3}\.){3}\d{1,3}\b|\\\\|(?:^|[\s（(：:])\/(?:[\p{L}\w.-]+\/)+[\p{L}\w.-]+)/iu;

export function fact(value, location) {
  const clean = typeof value === 'string' ? value.replace(/`([^`\n]+)`/g, '$1').trim() : '';
  if (!clean || unsafeMarkup.test(clean.replaceAll('意>智', '意大于智')) || maintenanceText.test(clean) || behaviorText.test(clean)
    || privateLocation.test(clean) || (clean.match(/[\da-f:]*:[\da-f:]+/gi) ?? []).some(isIPv6)
    || imperativeSentence.test(clean.replace(nonImperativeWords, ''))) {
    throw new Error(`${location} 含空值、维护内容、链接、标记或行为指令。`);
  }
  return clean;
}

function readRows(section, headers, location) {
  const lines = section?.split('\n').filter(line => line.startsWith('|')) ?? [];
  if (lines.length < 3 || !/^\|(?:\s*:?-{3,}:?\s*\|)+$/.test(lines[1])) {
    throw new Error(`${location} 缺少可导出的资料表。`);
  }
  const actualHeaders = lines[0].split('|').slice(1, -1).map(cell => cell.trim());
  if (actualHeaders.join('|') !== headers.join('|')) throw new Error(`${location} 的表头不符。`);
  return lines.slice(2).map((line, index) => {
    const cells = line.split('|');
    if (cells.length !== headers.length + 2 || cells[0] !== '' || cells.at(-1).trim() !== '') {
      throw new Error(`${location} 第 ${index + 1} 行列数不符。`);
    }
    return cells.slice(1, -1).map(cell => cell.trim());
  });
}

function readSkills(text, location) {
  return readRows(findSkillTable(text), ['技能', '各段倍率', '工作台按钮', '备注'], location).map(([name, values, buttons, note]) => {
    const detail = `${location} ${name}`;
    const multipliers = fact(values, `${detail} 倍率`);
    if (!/^(?:—|\d+(?:\.\d+)?%(?:\s*[/；]\s*\d+(?:\.\d+)?%)*)$/.test(multipliers)) {
      throw new Error(`${detail} 倍率字段不是展示倍率。`);
    }
    const labels = extractCodes(buttons);
    if (!labels.length) throw new Error(`${detail} 缺少工作台按钮。`);
    fact(buttons, `${detail} 按钮`);
    return {
      name: fact(name, detail),
      multipliers,
      buttons: labels.map(label => fact(label, `${detail} 按钮`)),
      note: fact(note, `${detail} 备注`),
    };
  });
}

function readEffects(text, location) {
  const blocks = findEffectBlocks(text);
  if (blocks.length !== [...text.matchAll(/<!-- effect:/g)].length) {
    throw new Error(`${location} 的效果标记不完整。`);
  }
  return blocks.map(([, title, , body]) => {
    const detail = `${location} ${title}`;
    const fields = new Map();
    for (const line of body.split('\n')) {
      if (!line.startsWith('- ')) continue;
      const [, field, value] = /^- ([^：]+)：(.+)$/.exec(line) ?? [];
      if (!effectFields.includes(field) || fields.has(field)) {
        throw new Error(`${detail} 包含未定义或重复的效果字段。`);
      }
      fields.set(field, fact(value, `${detail} ${field}`));
    }
    if (requiredEffectFields.some(field => !fields.has(field))) throw new Error(`${detail} 缺少必需字段。`);
    return { name: fact(title, detail), fields: Object.fromEntries(fields) };
  });
}

function readGearPieces(text, location) {
  const section = /^<!-- gear-items: [\w-]+ -->\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1];
  return readRows(section, ['装备', '基础防御', '词条 1', '词条 2', '词条 3'], location).map(([name, defense, ...attributes]) => {
    if (!/^\d+(?:\.\d+)?$/.test(defense)) throw new Error(`${location} ${name} 的基础防御无效。`);
    return {
      name: fact(name, `${location} 装备名称`),
      defense: Number(defense),
      attributes: attributes.filter(attribute => attribute !== '—').map(attribute => fact(attribute, `${location} 装备词条`)),
    };
  });
}

function readExampleLoadout(text, location) {
  const section = /^## 常用配置\n([\s\S]*?)(?=^## |$(?![\s\S]))/m.exec(text)?.[1];
  const setup = section?.match(/^干员 (\d+) 级、零潜，([ABEQ](?:\/[ABEQ])* 专[一二三](?:、[ABEQ](?:\/[ABEQ])* 专[一二三])*)。武器「(.+?)」(\d+) 级、([零一二三四五])潜，三项技能档 (\d+)\/(\d+)\/(\d+)。$/m);
  if (!section) return undefined;
  if (!setup) throw new Error(`${location} 的示例配置格式无效。`);
  const [, level, stages, weapon, weaponLevel, weaponPotential, ...ranks] = setup;
  const stageByLabel = { 一: 'M1', 二: 'M2', 三: 'M3' };
  const skillEntries = stages.split('、').flatMap(group => {
    const [skills, stage] = group.split(' 专');
    return skills.split('/').map(skill => [skill, stageByLabel[stage]]);
  });
  const skillStages = Object.fromEntries(skillEntries);
  if (skillEntries.length !== 4 || Object.keys(skillStages).length !== 4) {
    throw new Error(`${location} 常用配置的技能档位不完整或重复。`);
  }
  const mastery = new Set(Object.values(skillStages));
  const equipment = readEquipmentSlots(section, location).map(piece => ({
    ...piece, name: fact(piece.name, `${location} 装备`),
  }));
  const scope = /^配置说明：(.+)$/m.exec(section)?.[1] ?? '此配置记录历史样例，技能等级、武器和装备档位仅适用于该样例。';
  return {
    level: Number(level), potential: 0,
    ...(mastery.size === 1 ? { skillStage: skillStages.A } : { skillStages }),
    weapon: { name: fact(weapon, `${location} 武器`), level: Number(weaponLevel), potential: '零一二三四五'.indexOf(weaponPotential), ranks: ranks.map(Number) },
    equipment, scope: fact(scope, location),
  };
}

async function readResources(docs, folder) {
  const directory = path.join(docs, folder);
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const resources = [];
  const names = new Set();
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const text = (await fs.readFile(path.join(directory, entry.name), 'utf8'))
      .replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')
      .replace(/<!--[\s\S]*?-->/g, comment => structureMarker.test(comment) ? comment : '');
    if (!publicationMarker.test(text)) continue;
    const location = `${folder}/${entry.name}`;
    const name = fact(/^# (.+)$/m.exec(text)?.[1], location);
    if (names.has(name) || !text.includes('<!-- effect-knowledge:v1 -->')) {
      throw new Error(`${location} 名称重复或缺少知识格式标记。`);
    }
    names.add(name);
    const source = fact(/^数值按 AKEData .+。$/m.exec(text)?.[0], `${location} 来源`);
    const effects = readEffects(text, location);
    if (!effects.length && folder !== 'gear-sets') throw new Error(`${location} 缺少效果条目。`);
    const resource = { name, source, effects };
    if (folder === 'operators') {
      resource.skillScale = '本表倍率按专三（M3）列出，示例配装的技能等级另列。';
      resource.skills = readSkills(text, location);
      const loadout = readExampleLoadout(text, location);
      if (loadout) resource.exampleLoadout = loadout;
    }
    if (folder === 'weapons') resource.rankScale = '各词条的九个数依次对应该项武器技能的 R1 至 R9。';
    if (folder === 'gear-sets') {
      resource.levelScale = '单件词条的四个数依次对应强化档 L0、L1、L2、L3，基础防御单列。';
      resource.setCondition = name === '纾难' ? '纾难按散件配置，没有同名三件套效果。' : '套装效果以同一佩戴者装备本系列三件为前提。';
      resource.pieces = readGearPieces(text, location);
    }
    resources.push(resource);
  }
  if (!resources.length) throw new Error(`${folder} 没有标记为可导出的资料。`);
  return resources;
}

async function readWorkbenchUi(docs) {
  const input = JSON.parse(await fs.readFile(path.join(docs, 'public-ui-reference.json'), 'utf8'));
  if (!Array.isArray(input) || !input.length) throw new Error('缺少工作台控件资料。');
  return input.map((entry, index) => {
    const label = `工作台控件 ${index + 1}`;
    if (Object.keys(entry).length !== 4 || !controlRoles.has(entry.role)) throw new Error(`${label} 格式无效。`);
    return {
      page: fact(entry.page, `${label} 页面`),
      role: entry.role,
      name: fact(entry.name, `${label} 控件名`),
      behavior: fact(entry.behavior, `${label} 页面行为`),
    };
  });
}

export async function buildAiTimelineReference(docs = knowledgeDir, channelPath = stableChannel) {
  const channel = JSON.parse(await fs.readFile(channelPath, 'utf8'));
  if (!/^\d{8}\.\d{6}\.[a-f0-9]+$/.test(channel.releaseVersion)) throw new Error('官方资源版本格式无效。');
  const [operators, weapons, gearSets, workbenchUi] = await Promise.all([
    readResources(docs, 'operators'), readResources(docs, 'weapons'), readResources(docs, 'gear-sets'), readWorkbenchUi(docs),
  ]);
  return { officialResourceVersion: channel.releaseVersion, operators, weapons, gearSets, workbenchUi };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const { values } = parseArgs({ options: { out: { type: 'string' } } });
    const reference = await buildAiTimelineReference();
    if (values.out) await fs.writeFile(values.out, `${JSON.stringify(reference, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    console.log(`AI 参考资料检查通过：${reference.operators.length} 名干员、${reference.weapons.length} 把武器、${reference.gearSets.length} 个套装、${reference.workbenchUi.length} 项控件。`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
