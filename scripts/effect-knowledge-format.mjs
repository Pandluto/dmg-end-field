export const effectFields = [
  '效果', '条件', '持续和层数', '叠加和刷新', '内置冷却', '快照或实时', '消耗', '对象', '乘区', '工作台', '可信度',
];

export const requiredEffectFields = ['效果', '工作台', '可信度'];

export const extractCodes = value => [...value.matchAll(/`([^`]+)`/g)].map(match => match[1]);

export const findSkillTable = text => /<!-- skill-rows -->\n([\s\S]*?)<!-- \/skill-rows -->/.exec(text)?.[1];

export function findEffectBlocks(text) {
  return [...text.matchAll(/^### (.+)\n<!-- effect: ([a-z0-9.-]+) -->\n([\s\S]+?)(?=^#{2,3} |$(?![\s\S]))/gm)];
}
