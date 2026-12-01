import { operatorEffectId, projectManualOperatorBuffs } from './manualOperatorBuffs';
import type { ElementType } from '../../types';
import type { SkillButtonBuff } from '../../types/storage';
import { normalizePotentialModifiers, operatorBuffValueAtLevel, type OperatorBuffMetadata, type OperatorPotentialModifier } from '../domain/operatorModifier';
import { publishedBuffElements } from '../data/publishedBuffElements';
import publishedRules from '../data/publishedOperatorModifiers.json';
import type { ResolvedHitTemplate } from './skillDamage.types';
import type { BuffExtraHitConfig } from '../domain/buff';

const publishedModifiers = new Map(Object.entries(publishedRules).map(([id, rules]) => [id, normalizePotentialModifiers(rules) ?? []]));

// Earlier resources kept the action-dependent base values on separate skill buttons.
const actionBuffBindings = [
  { operator: 'chr_0036_jsspsi', skill: 'skill-E-1', sourceSkill: 'skill-E-2', effectId: 'sui-infliction-per-layer', layer: true },
  { operator: 'chr_0040_sweetpie', skill: 'skill-B-1', sourceSkill: 'skill-B-2', effectId: 'sweetpie-fervor-per-layer', layer: true },
  { operator: 'luoxi', skill: 'skill-E-2', sourceSkill: 'skill-E-3', effectId: 'luoxi-infliction-per-layer', layer: true },
  { operator: 'chr_0038_purrche', skill: 'skill-Q-4', sourceSkill: 'skill-Q-1', effectId: 'purrche-ultimate-bomb', layer: false },
  { operator: 'chr_0038_purrche', skill: 'skill-Q-4', sourceSkill: 'skill-Q-2', effectId: 'purrche-ultimate-craft', layer: false },
  { operator: 'chr_0038_purrche', skill: 'skill-Q-4', sourceSkill: 'skill-Q-3', effectId: 'purrche-ultimate-special-gift', layer: false },
];

function potentialRank(value?: string): number {
  return value === '满潜' ? 5 : Number.parseInt(value ?? '', 10) || 0;
}

export function additionalDamageBonusElement(buff: SkillButtonBuff): ElementType | undefined {
  if (buff.additionalDamageBonusElement) return buff.additionalDamageBonusElement;
  const legacy = publishedBuffElements[buff.ownerCharacterId ?? '']?.[operatorEffectId(buff)];
  return legacy && legacy.type === buff.type ? legacy.element : undefined;
}

export function isLegacyOperatorConditionalSkill(operatorId: string, skillId: string | undefined): boolean {
  return (operatorId === 'kamiao' && skillId === 'skill-E-2')
    || actionBuffBindings.some((binding) => binding.operator === operatorId && binding.sourceSkill === skillId);
}

interface ConfiguredSkill extends BuffOwner {
  operatorId: string;
  runtimeSkillId: string;
  legacyLayerActionPresent?: boolean;
  multiplierOf: (skillId: string) => number | undefined;
}

interface BuffOwner {
  manualPotentialBuffs?: boolean;
  manualAction?: boolean;
  potential?: string;
  potentialModifiers?: OperatorPotentialModifier[];
  skillLevels?: Partial<Record<string, string>>;
  buffs?: Partial<Record<'talent' | 'potential' | 'skill', { effects: Record<string, OperatorBuffMetadata & { extraHitConfig?: BuffExtraHitConfig }> }>>;
}

function findOwnerEffect(owner: BuffOwner | undefined, group: SkillButtonBuff['ownerBuffGroup'], effectId: string) {
  if (group === 'skill' || group === 'potential' || group === 'talent') return owner?.buffs?.[group]?.effects[effectId];
  return Object.values(owner?.buffs ?? {}).find((entry) => entry.effects[effectId])?.effects[effectId];
}

function ownerRules(id: string, owner?: BuffOwner) {
  const explicit = owner?.manualPotentialBuffs ? (owner.manualAction ? [] : undefined) : owner?.potentialModifiers;
  return activeRules(id, owner?.potential, explicit);
}

function activeRules(owner: string, potential: string | undefined, explicit?: OperatorPotentialModifier[]) {
  const rank = potentialRank(potential);
  return (explicit ?? publishedModifiers.get(owner) ?? []).filter((rule) => rule.potential <= rank);
}

function applyRules(base: number, rules: OperatorPotentialModifier[], scope?: ConfiguredSkill): number {
  return rules.reduce((current, rule) => {
    if (rule.skipWhenLegacyLayer && scope?.legacyLayerActionPresent) return current;
    const value = rule.sourceSkill ? scope?.multiplierOf(rule.sourceSkill) : rule.value;
    if (value === undefined) return current;
    return rule.op === 'multiply' ? current * value : current + value;
  }, base);
}

/** Resolve the level-bound base before potential modifiers. Legacy separate actions suppress the equivalent extra layer. */
export function resolveOperatorActionBuffs(buffs: SkillButtonBuff[], scope: ConfiguredSkill): SkillButtonBuff[] {
  const rules = ownerRules(scope.operatorId, scope);
  const prepared = buffs.flatMap((buff) => {
    const effectId = operatorEffectId(buff);
    const effect = findOwnerEffect(scope, buff.ownerBuffGroup, effectId);
    if (effect?.defaultForSkillId && effect.defaultForSkillId !== scope.runtimeSkillId) return [];
    const binding = actionBuffBindings.find((entry) => entry.effectId === effectId && (!buff.ownerCharacterId || entry.operator === buff.ownerCharacterId));
    if (!binding) return [buff];
    if (binding.operator !== scope.operatorId || binding.skill !== scope.runtimeSkillId) return [];
    const source = operatorBuffValueAtLevel(effect, scope.skillLevels) ?? scope.multiplierOf(binding.sourceSkill);
    if (binding.layer) {
      if (scope.legacyLayerActionPresent) return [];
      const modifiers = rules.filter((rule) => rule.buffEffectId === effectId && rule.field === 'value');
      return [{ ...buff, value: applyRules(source ?? buff.value ?? 0, modifiers, scope) }];
    }
    if (!buff.extraHitConfig) return [];
    const modifiers = rules.filter((rule) => rule.buffEffectId === effectId && rule.field === 'extraHitMultiplier');
    const baseMultiplier = applyRules(source ?? buff.extraHitConfig.baseMultiplier, modifiers, scope);
    return [{ ...buff, extraHitConfig: { ...buff.extraHitConfig, baseMultiplier } }];
  });
  return projectManualOperatorBuffs(prepared,scope.operatorId,scope.multiplierOf,scope.legacyLayerActionPresent);
}

export function resolveOperatorActionHits(hits: ResolvedHitTemplate[], scope: ConfiguredSkill, sprintHits?: number): ResolvedHitTemplate[] {
  const rules = ownerRules(scope.operatorId, scope)
    .filter((rule) => rule.skill === scope.runtimeSkillId && rule.field === 'multiplier');
  const sprintCount = scope.operatorId === 'chr_0037_minghe' && scope.runtimeSkillId === 'skill-Q-1' && sprintHits !== undefined
    ? Math.max(0, Math.min(7, sprintHits)) : undefined;
  if (!rules.length && (sprintCount === undefined || (sprintCount === 7 && hits[0]?.perHitMultiplier === undefined))) return hits;
  return hits.map((hit, index) => {
    const base = index === 0 && sprintCount !== undefined
      ? (hit.perHitMultiplier === undefined ? hit.multiplier * (sprintCount / 7) : hit.perHitMultiplier * sprintCount)
      : hit.multiplier;
    const modifiers = rules.filter((rule) => !rule.hitKey || rule.hitKey === hit.key);
    return { ...hit, multiplier: applyRules(base, modifiers, scope) };
  });
}

export function resolveOperatorPotentialBuffs(buffs: SkillButtonBuff[], ownerOf: (id: string) => BuffOwner | string | undefined): SkillButtonBuff[] {
  return buffs.map((buff) => {
    const id = buff.ownerCharacterId;
    if (!id || (buff.ownerBuffDomain && buff.ownerBuffDomain !== 'operator')) return buff;
    const stored = ownerOf(id);
    const owner = typeof stored === 'string' ? { potential: stored } : stored;
    const effectId = operatorEffectId(buff);
    const effect = owner?.manualPotentialBuffs && !owner.manualAction && !buff.manualEffects ? undefined : findOwnerEffect(owner, buff.ownerBuffGroup, effectId);
    const levelValue = operatorBuffValueAtLevel(effect, owner?.skillLevels);
    const base = levelValue ?? buff.value;
    const result = effect?.additionalDamageBonusElement
      ? { ...buff, additionalDamageBonusElement: effect.additionalDamageBonusElement } : buff;
    // An action binding must get its level-specific base multiplier before a potential adjustment.
    if (actionBuffBindings.some((entry) => entry.operator === id && entry.effectId === effectId)) return result;
    const rules = ownerRules(id, owner).filter((rule) => rule.buffEffectId === effectId);
    if (buff.extraHitConfig) {
      const modifiers = rules.filter((rule) => rule.field === 'extraHitMultiplier');
      const baseMultiplier = applyRules(levelValue ?? buff.extraHitConfig.baseMultiplier, modifiers);
      const useOwnerPanel = effect?.extraHitConfig?.useOwnerPanel ?? buff.extraHitConfig.useOwnerPanel;
      return baseMultiplier === buff.extraHitConfig.baseMultiplier && useOwnerPanel === buff.extraHitConfig.useOwnerPanel
        ? result : { ...result, extraHitConfig: { ...buff.extraHitConfig, baseMultiplier, useOwnerPanel } };
    }
    if (base === undefined) return result;
    const value = applyRules(base, rules.filter((rule) => rule.field === 'value'));
    return value === result.value ? result : { ...result, value };
  });
}
