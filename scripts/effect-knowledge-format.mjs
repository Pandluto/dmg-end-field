export const effectFields = [
  '效果', '条件', '持续和层数', '叠加和刷新', '内置冷却', '快照或实时', '消耗', '对象', '乘区', '工作台', '可信度',
];

export const requiredEffectFields = ['效果', '工作台', '可信度'];

export const extractCodes = value => [...value.matchAll(/`([^`]+)`/g)].map(match => match[1]);

export const findSkillTable = text => /<!-- skill-rows -->\n([\s\S]*?)<!-- \/skill-rows -->/.exec(text)?.[1];

export function findEffectBlocks(text) {
  return [...text.matchAll(/^### (.+)\n<!-- effect: ([a-z0-9.-]+) -->\n([\s\S]+?)(?=^#{2,3} |$(?![\s\S]))/gm)];
}

const equipmentSlots = new Map([
  ['护甲', 'armor'], ['配件1', 'accessory1'], ['配件2', 'accessory2'], ['护手', 'glove'],
]);

export function readEquipmentSlots(section, location) {
  const line = /^装备槽位：(.+?)。/m.exec(section)?.[1];
  const found = new Set();
  const equipment = (line?.split('、') ?? []).map(entry => {
    const [, label, name, ranks] = /^(护甲|配件[12]|护手)＝([^（）]+)（([0-3](?:\/[0-3])*)）$/.exec(entry) ?? [];
    const slot = equipmentSlots.get(label);
    if (!slot || found.has(slot)) throw new Error(`${location} 的装备槽名无效或重复：${entry}`);
    found.add(slot);
    return { slot, name, levels: ranks.split('/').map(Number) };
  });
  if (found.size !== equipmentSlots.size) throw new Error(`${location} 缺少装备槽。`);
  return equipment;
}
