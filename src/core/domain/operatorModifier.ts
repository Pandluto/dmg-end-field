import type { ElementType } from '../../types';

export interface OperatorPotentialModifier {
  potential: number;
  skill?: string;
  buffEffectId?: string;
  field: 'multiplier' | 'value' | 'extraHitMultiplier';
  op: 'add' | 'multiply';
  value?: number;
  sourceSkill?: string;
  hitKey?: string;
  skipWhenLegacyLayer?: boolean;
}

export interface ManualOperatorEffect {
  field: 'multiplier' | 'value' | 'extraHitMultiplier' | 'inkRate' | 'thunderArtsPerPoint' | 'thunderNearbyFactor' | 'smashMultiplier';
  op: 'add' | 'multiply' | 'set';
  value?: number;
  sourceSkill?: string;
  skill?: string;
  buffEffectId?: string;
  hitKey?: string;
  skipWhenLegacyLayer?: boolean;
  requiresBuffEffectId?: string;
}

export interface StoredOperatorBuffMetadata {
  manualEffects?: ManualOperatorEffect[];
  manualOperatorCard?: true;
  additionalDamageBonusElement?: ElementType;
  alternativeGroup?: string;
  alternativePriority?: number;
}

export function storedOperatorBuffMetadata(effect: StoredOperatorBuffMetadata): StoredOperatorBuffMetadata {
  return {
    ...(effect.manualOperatorCard || effect.manualEffects?.length ? { manualOperatorCard: true } : {}),
    ...(effect.manualEffects?.length ? { manualEffects: effect.manualEffects } : {}),
    ...(effect.alternativeGroup ? { alternativeGroup: effect.alternativeGroup, alternativePriority: effect.alternativePriority ?? 0 } : {}),
    ...(effect.additionalDamageBonusElement ? { additionalDamageBonusElement: effect.additionalDamageBonusElement } : {}),
  };
}

export interface OperatorBuffMetadata extends StoredOperatorBuffMetadata {
  condition?: string;
  defaultForSkillId?: string;
  levelSourceSkill?: 'A' | 'B' | 'E' | 'Q';
  levels?: Record<string, number>;
}

const elements = ['physical', 'fire', 'ice', 'electric', 'nature'] as const;
const skillTypes = ['A', 'B', 'E', 'Q'] as const;

export function normalizeOperatorBuffMetadata(raw: Record<string, unknown>): OperatorBuffMetadata {
  const metadata: OperatorBuffMetadata = {};
  if (typeof raw.alternativeGroup === 'string' && raw.alternativeGroup.trim()) {
    metadata.alternativeGroup = raw.alternativeGroup.trim();
    metadata.alternativePriority = typeof raw.alternativePriority === 'number' && Number.isFinite(raw.alternativePriority) ? raw.alternativePriority : 0;
  }
  if (raw.manualOperatorCard === true) metadata.manualOperatorCard = true;
  if (typeof raw.condition === 'string' && raw.condition) metadata.condition = raw.condition;
  if (typeof raw.defaultForSkillId === 'string' && raw.defaultForSkillId.trim()) metadata.defaultForSkillId = raw.defaultForSkillId;
  if (Array.isArray(raw.manualEffects)) {
    const fields = ['multiplier','value','extraHitMultiplier','inkRate','thunderArtsPerPoint','thunderNearbyFactor','smashMultiplier'];
    const rules = raw.manualEffects.filter((rule): rule is ManualOperatorEffect => rule && typeof rule === 'object'
      && fields.includes(rule.field) && ['add','multiply','set'].includes(rule.op)
      && (Number.isFinite(rule.value) || typeof rule.sourceSkill === 'string'));
    if (rules.length) metadata.manualEffects = rules;
  }
  if (elements.some((element) => element === raw.additionalDamageBonusElement)) {
    metadata.additionalDamageBonusElement = raw.additionalDamageBonusElement as ElementType;
  }
  if (!skillTypes.some((type) => type === raw.levelSourceSkill) || !raw.levels || typeof raw.levels !== 'object') return metadata;
  const levels = Object.entries(raw.levels).filter((entry): entry is [string, number] =>
    /^(L[1-9]|M[1-3])$/.test(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]));
  if (levels.length) {
    metadata.levelSourceSkill = raw.levelSourceSkill as OperatorBuffMetadata['levelSourceSkill'];
    metadata.levels = Object.fromEntries(levels);
  }
  return metadata;
}

export function operatorBuffValueAtLevel(effect: OperatorBuffMetadata | undefined, levels: Partial<Record<string, string>> | undefined): number | undefined {
  if (!effect?.levelSourceSkill || !effect.levels) return undefined;
  return effect.levels[levels?.[effect.levelSourceSkill] ?? 'M3'] ?? effect.levels.M3;
}

export function normalizePotentialModifiers(value: unknown): OperatorPotentialModifier[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((rule): rule is OperatorPotentialModifier => {
    if (!rule || typeof rule !== 'object' || !Number.isInteger(rule.potential) || rule.potential < 1 || rule.potential > 5) return false;
    if (!['add', 'multiply'].includes(rule.op) || !(Number.isFinite(rule.value) || typeof rule.sourceSkill === 'string')) return false;
    if (rule.field === 'multiplier') return typeof rule.skill === 'string' && !rule.buffEffectId;
    return typeof rule.buffEffectId === 'string' && !rule.skill && Number.isFinite(rule.value) && !rule.sourceSkill
      && ['value', 'extraHitMultiplier'].includes(rule.field);
  });
}
