import type { OperatorBuffMetadata, OperatorPotentialModifier } from '../core/domain/operatorModifier';
import { pinyin } from 'pinyin-pro';
import type { BuffEffectKind, BuffExtraHitConfig, BuffMultiplier } from '../core/domain/buff';
import * as draftBuffModel from './operatorDraftBuffModel';

export const RARITY_OPTIONS = [4, 5, 6] as const;
export const PROFESSION_OPTIONS = ['突击', '重装', '近卫', '辅助', '先锋', '术师'] as const;
export const WEAPON_OPTIONS = ['手铳', '双手剑', '长柄武器', '法术单元', '单手剑'] as const;
export function normalizeWeaponType(value: unknown): string {
  const label = typeof value === 'string' ? value.trim() : '';
  return label === '施术单元' ? '法术单元' : label;
}
export const ABILITY_OPTIONS = ['力量', '敏捷', '智识', '意志'] as const;
export const ELEMENT_OPTIONS = ['physical', 'fire', 'ice', 'electric', 'nature'] as const;
export const SKILL_LEVEL_KEYS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'] as const;
export const ATTRIBUTE_LEVEL_KEYS = ['level1', 'level20', 'level40', 'level60', 'level80', 'level90'] as const;
export const ATTRIBUTE_ROWS = [
  ['strength', '力量'],
  ['agility', '敏捷'],
  ['intelligence', '智识'],
  ['will', '意志'],
  ['atk', '攻击'],
  ['hp', '生命'],
] as const;
export const ATTRIBUTE_LEVEL_LABELS: Record<AttributeLevelKey, string> = {
  level1: '1',
  level20: '20',
  level40: '40',
  level60: '60',
  level80: '80',
  level90: '90',
};
export const OPERATOR_BUFF_GROUPS = [
  { key: 'talent', label: '天赋' },
  { key: 'potential', label: '潜能' },
  { key: 'skill', label: '技能' },
] as const;
export const SKILL_BUTTON_TYPES = ['A', 'B', 'E', 'Q', 'Dot'] as const;
export const SKILL_TYPE_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'A', label: 'A' },
  { key: 'B', label: 'B' },
  { key: 'E', label: 'E' },
  { key: 'Q', label: 'Q' },
  { key: 'Dot', label: 'Dot' },
  { key: 'other', label: '其他' },
] as const;
export const OPERATOR_BUFF_CATEGORIES = ['passive', 'condition', 'countable'] as const;
export const OPERATOR_BUFF_BUSINESS_TYPE_LABELS: Record<draftBuffModel.OperatorBuffBusinessType, string> = {
  passive: 'passive 常驻',
  condition: 'condition 条件',
  countable: 'countable 计层',
  multiplier: 'multiplier 乘区乘算',
  extraHit: '额外伤害段（普通继承 / 源石技艺）',
};

export type SkillButtonType = 'A' | 'B' | 'E' | 'Q' | 'Dot';
export type HitSkillType = SkillButtonType;
export type SkillTypeFilter = (typeof SKILL_TYPE_FILTERS)[number]['key'];
export type HitElement = 'physical' | 'fire' | 'ice' | 'electric' | 'nature';
export type SkillLevelKey = (typeof SKILL_LEVEL_KEYS)[number];
export type AttributeLevelKey = (typeof ATTRIBUTE_LEVEL_KEYS)[number];
export type AttributeKey = (typeof ATTRIBUTE_ROWS)[number][0];
export type AttributeLevels = Record<AttributeKey, Record<AttributeLevelKey, number>>;
export type OperatorBuffGroupKey = (typeof OPERATOR_BUFF_GROUPS)[number]['key'];
export type OperatorBuffCategory = (typeof OPERATOR_BUFF_CATEGORIES)[number];
export type OperatorBuffValueMode = 'fixed' | 'derived';
export type OperatorBuffDerivedSource = 'hp' | 'atk' | 'strength' | 'agility' | 'intelligence' | 'will' | 'sourceSkill';
export type OperatorBuffs = Record<OperatorBuffGroupKey, { effects: Record<string, OperatorBuffEffect> }>;

export interface OperatorBuffDerivedValue {
  source: OperatorBuffDerivedSource;
  perPointValue: number;
}

export interface OperatorBuffEffect extends OperatorBuffMetadata {
  schemaVersion?: 2;
  effectId: string;
  name: string;
  type: string;
  category: OperatorBuffCategory;
  value?: number;
  maxStacks?: number;
  unit?: 'flat' | 'percent' | string;
  description?: string;
  raw?: string;
  valueMode?: OperatorBuffValueMode;
  derivedValue?: OperatorBuffDerivedValue;
  effectKind?: BuffEffectKind;
  extraHitConfig?: BuffExtraHitConfig;
  multiplier?: BuffMultiplier;
}

export interface HitMetaDraft {
  multiplier?: number;
  displayName: string;
  element: HitElement;
  skillType: HitSkillType;
  levelSourceType?: HitSkillType;
  levels: Record<SkillLevelKey, number>;
}

export interface SkillDraft {
  displayName: string;
  description?: string;
  buttonType: SkillButtonType;
  iconUrl: string;
  hitCount: number;
  hitMeta: Record<string, HitMetaDraft>;
}

export interface OperatorDraft {
  manualPotentialBuffs?: boolean;
  potentialModifiers?: OperatorPotentialModifier[];
  id: string;
  name: string;
  avatarUrl: string;
  rarity: number;
  profession: string;
  weapon: string;
  element: string;
  mainStat: string;
  subStat: string;
  level: number;
  attributes: AttributeLevels;
  skills: Record<string, SkillDraft>;
  buffs: OperatorBuffs;
  mechanicNotes?: Partial<Record<keyof OperatorBuffs, Record<string, { name: string; description: string }>>>;
}

function getSkillIndexFromKey(skillKey: string) {
  const matched = skillKey.match(/(\d+)$/);
  return matched ? Number(matched[1]) : 1;
}

export function isSkillButtonType(value: unknown): value is SkillButtonType {
  return typeof value === 'string' && SKILL_BUTTON_TYPES.includes(value as SkillButtonType);
}

export function buildTypedSkillKey(buttonType: SkillButtonType, index: number) {
  return `skill-${buttonType}-${index}`;
}

export function getSkillFilterKey(skill: SkillDraft): SkillTypeFilter {
  return isSkillButtonType(skill.buttonType) ? skill.buttonType : 'other';
}

function getHitIndexFromKey(hitKey: string) {
  const matched = hitKey.match(/(\d+)$/);
  return matched ? Number(matched[1]) : 1;
}

export function createDefaultHit(hitKey = 'hit1'): HitMetaDraft {
  const hitIndex = getHitIndexFromKey(hitKey);
  return {
    displayName: `第${hitIndex}击`,
    element: 'physical',
    skillType: 'A',
    levels: Object.fromEntries(SKILL_LEVEL_KEYS.map((levelKey) => [levelKey, 0])) as Record<SkillLevelKey, number>,
  };
}

function createDefaultAttributeLevels(value = 0): AttributeLevels {
  return Object.fromEntries(
    ATTRIBUTE_ROWS.map(([attributeKey]) => [
      attributeKey,
      Object.fromEntries(ATTRIBUTE_LEVEL_KEYS.map((levelKey) => [levelKey, value])),
    ])
  ) as AttributeLevels;
}

function createDefaultBuffs(): OperatorBuffs {
  return draftBuffModel.createDefaultBuffs();
}

export function createDefaultBuffEffect(effectKey = 'effect1'): OperatorBuffEffect {
  return draftBuffModel.createDefaultBuffEffect(effectKey);
}

export function createDefaultSkill(buttonType: SkillButtonType = 'A', skillKey = 'skill-A-1'): SkillDraft {
  const skillIndex = getSkillIndexFromKey(skillKey);
  return {
    displayName: `新技能${skillIndex}`,
    buttonType,
    iconUrl: '',
    hitCount: 1,
    hitMeta: {
      hit1: createDefaultHit('hit1'),
    },
  };
}

export function createDefaultDraft(): OperatorDraft {
  return {
    id: 'custom-operator-001',
    name: '新干员',
    avatarUrl: '',
    rarity: 6,
    profession: '',
    weapon: '',
    element: 'physical',
    mainStat: '',
    subStat: '',
    level: 90,
    attributes: createDefaultAttributeLevels(),
    skills: {
      'skill-A-1': createDefaultSkill('A', 'skill-A-1'),
    },
    buffs: createDefaultBuffs(),
  };
}

export function createEmptyDraft(nextId = 'custom-operator-001'): OperatorDraft {
  return {
    ...createDefaultDraft(),
    id: nextId,
    name: '新建干员',
    skills: {},
  };
}

export function buildOperatorIdFromName(name: string) {
  const trimmedName = name.trim();
  if (!trimmedName) {
    return '';
  }
  const rawPinyin = pinyin(trimmedName, { toneType: 'none', type: 'array' })
    .map((item) => String(item).toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .join('');
  const normalized = (rawPinyin || trimmedName.toLowerCase())
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized;
}

export const getOperatorBuffTypeDisplayLabel = draftBuffModel.getOperatorBuffTypeDisplayLabel;

export function cloneDraft<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function syncHitCount(skill: SkillDraft) {
  skill.hitCount = Object.keys(skill.hitMeta).length;
}

export function normalizeAttributeLevels(rawAttributes: unknown): AttributeLevels {
  const source = rawAttributes && typeof rawAttributes === 'object' ? rawAttributes as Record<string, unknown> : {};
  return Object.fromEntries(
    ATTRIBUTE_ROWS.map(([attributeKey]) => {
      const rawValue = source[attributeKey];
      const legacyValue = typeof rawValue === 'number' ? rawValue : 0;
      const levelSource = rawValue && typeof rawValue === 'object' ? rawValue as Record<string, unknown> : {};
      return [
        attributeKey,
        Object.fromEntries(
          ATTRIBUTE_LEVEL_KEYS.map((levelKey) => [
            levelKey,
            typeof levelSource[levelKey] === 'number' ? levelSource[levelKey] : legacyValue,
          ])
        ),
      ];
    })
  ) as AttributeLevels;
}

export function validateRawDraftBuffMultipliers(rawDraft: Partial<OperatorDraft>) {
  draftBuffModel.validateRawDraftBuffMultipliers(rawDraft);
}

export function validateDraftBuffEffects(draft: OperatorDraft) {
  return draftBuffModel.validateDraftBuffEffects(draft);
}

export function normalizeBuffs(rawBuffs: unknown): OperatorBuffs {
  return draftBuffModel.normalizeBuffs(rawBuffs);
}

export function normalizeDraft(value: OperatorDraft) {
  value.attributes = normalizeAttributeLevels(value.attributes);
  value.buffs = normalizeBuffs(value.buffs);
  if (value.mechanicNotes) {
    const notes: OperatorDraft['mechanicNotes'] = {};
    for (const { key } of OPERATOR_BUFF_GROUPS) {
      const entries = Object.entries(value.mechanicNotes[key] ?? {}).filter(([, note]) =>
        note && typeof note.name === 'string' && typeof note.description === 'string');
      if (entries.length) notes[key] = Object.fromEntries(entries);
    }
    value.mechanicNotes = notes;
  }
  Object.entries(value.skills).forEach(([skillKey, skill]) => {
    if (!skill.displayName?.trim()) {
      skill.displayName = createDefaultSkill(skill.buttonType, skillKey).displayName;
    }
    Object.entries(skill.hitMeta).forEach(([hitKey, hit]) => {
      if (!hit.displayName?.trim()) {
        hit.displayName = createDefaultHit(hitKey).displayName;
      }
      const fallbackValue = typeof hit.multiplier === 'number' ? hit.multiplier : 0;
      hit.levels = Object.fromEntries(
        SKILL_LEVEL_KEYS.map((levelKey) => [levelKey, typeof hit.levels?.[levelKey] === 'number' ? hit.levels[levelKey] : fallbackValue])
      ) as Record<SkillLevelKey, number>;
      delete hit.multiplier;
    });
    syncHitCount(skill);
  });
  return value;
}

export function parseImportedDraft(rawText: string) {
  const parsed = JSON.parse(rawText) as Partial<OperatorDraft>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON 根节点必须是对象');
  }
  if (!parsed.id || !parsed.name || !parsed.skills || typeof parsed.skills !== 'object') {
    throw new Error('JSON 缺少 id / name / skills');
  }
  validateRawDraftBuffMultipliers(parsed);
  return normalizeDraft(parsed as OperatorDraft);
}

export function getNextSkillKeyByType(draft: OperatorDraft, buttonType: SkillButtonType) {
  let index = 1;
  while (draft.skills[buildTypedSkillKey(buttonType, index)]) {
    index += 1;
  }
  return buildTypedSkillKey(buttonType, index);
}

export function getNextDraftId(existingIds: string[]) {
  let index = 1;
  while (existingIds.includes(`custom-operator-${String(index).padStart(3, '0')}`)) {
    index += 1;
  }
  return `custom-operator-${String(index).padStart(3, '0')}`;
}

export function getNextHitKey(skill: SkillDraft) {
  let index = 1;
  while (skill.hitMeta[`hit${index}`]) {
    index += 1;
  }
  return `hit${index}`;
}

export function getNextBuffEffectKey(effects: Record<string, OperatorBuffEffect>) {
  let index = 1;
  while (effects[`effect${index}`]) {
    index += 1;
  }
  return `effect${index}`;
}

export function syncSkillOrderWithDraft(skillOrder: string[], draft: OperatorDraft) {
  const keys = Object.keys(draft.skills);
  const filtered = skillOrder.filter((key) => keys.includes(key));
  const missing = keys.filter((key) => !filtered.includes(key));
  return [...filtered, ...missing];
}

export function moveSkillKey(skillOrder: string[], fromKey: string, toKey: string) {
  if (fromKey === toKey) {
    return skillOrder;
  }

  const nextOrder = [...skillOrder];
  const fromIndex = nextOrder.indexOf(fromKey);
  const toIndex = nextOrder.indexOf(toKey);
  if (fromIndex === -1 || toIndex === -1) {
    return skillOrder;
  }

  nextOrder.splice(fromIndex, 1);
  nextOrder.splice(toIndex, 0, fromKey);
  return nextOrder;
}

export function buildOrderedDraft(draft: OperatorDraft, skillOrder: string[]) {
  const nextSkills: Record<string, SkillDraft> = {};
  const nextOrder = syncSkillOrderWithDraft(skillOrder, draft);
  nextOrder.forEach((skillKey) => {
    nextSkills[skillKey] = draft.skills[skillKey];
  });
  return {
    ...draft,
    skills: nextSkills,
  };
}

export function reorderDraftStructure(draft: OperatorDraft) {
  const nextSkills: Record<string, SkillDraft> = {};
  const skillKeyMap: Record<string, string> = {};
  const nextTypeIndexes: Record<SkillButtonType, number> = {
    A: 0,
    B: 0,
    E: 0,
    Q: 0,
    Dot: 0,
  };
  const orderedSkillKeys = Object.keys(draft.skills);
  orderedSkillKeys.forEach((skillKey, skillIndex) => {
    const skill = cloneDraft(draft.skills[skillKey]);
    const nextSkillKey = isSkillButtonType(skill.buttonType)
      ? buildTypedSkillKey(skill.buttonType, nextTypeIndexes[skill.buttonType] += 1)
      : `skill-other-${skillIndex + 1}`;
    const nextHitMeta: Record<string, HitMetaDraft> = {};
    Object.entries(skill.hitMeta).forEach(([, hit], hitIndex) => {
      const nextHitKey = `hit${hitIndex + 1}`;
      nextHitMeta[nextHitKey] = {
        ...hit,
        displayName: hit.displayName?.trim() ? hit.displayName : createDefaultHit(nextHitKey).displayName,
      };
    });
    skill.hitMeta = nextHitMeta;
    syncHitCount(skill);
    skillKeyMap[skillKey] = nextSkillKey;
    nextSkills[nextSkillKey] = skill;
  });
  return {
    draft: {
      ...draft,
      skills: nextSkills,
    },
    skillKeyMap,
  };
}
