import type { SkillButtonBuff } from '../../types/storage';
import type { ManualOperatorEffect } from '../domain/operatorModifier';
import { isInkSettlement } from './timelineMechanics';
import type { ResolvedHitTemplate } from './skillDamage.types';

export function operatorEffectId(buff: SkillButtonBuff): string {
  const key = buff.id.startsWith('mobile-operator:') ? buff.id : buff.name;
  return key.slice(key.lastIndexOf(':') + 1);
}

export function manualValue(base: number, rules: ManualOperatorEffect[]): number {
  const sets = rules.filter((rule) => rule.op === 'set').map((rule) => rule.value ?? base);
  const initial = sets.length ? Math.max(...sets) : base;
  return rules.reduce((value, rule) => {
    if (rule.value === undefined || rule.op === 'set') return value;
    return rule.op === 'multiply' ? value * rule.value : value + rule.value;
  }, initial);
}

function operatorAlternativeGroups(buffs: readonly SkillButtonBuff[]) {
  const groups = new Map<string, SkillButtonBuff[]>();
  for (const buff of buffs) {
    if (!buff.alternativeGroup) continue;
    const key = JSON.stringify([buff.ownerCharacterId, buff.alternativeGroup]);
    const group = groups.get(key);
    if (group) group.push(buff);
    else groups.set(key, [buff]);
  }
  return [...groups.values()].filter((group) => group.length > 1).map((group) =>
    group.sort((a, b) => (b.alternativePriority ?? 0) - (a.alternativePriority ?? 0) || a.id.localeCompare(b.id)));
}

export function manualBuffSelectionNotices(buffs: readonly SkillButtonBuff[], actor: string, skillId?: string) {
  const notices = operatorAlternativeGroups(buffs).map(([winner, ...others]) =>
    `「${[winner, ...others].map((buff) => buff.displayName).join('」与「')}」属于替代档，请只保留一条。当前按「${winner.displayName}」计算。`);
  if (!isInkSettlement(actor, skillId) && buffs.some((buff) => buff.manualEffects?.some((rule) => rule.field === 'inkRate'))) {
    notices.push('笔意记录比例只对祀的「笔意结算」生效，在当前动作无效。');
  }
  return notices;
}

export function projectManualOperatorBuffs(buffs: SkillButtonBuff[], actor: string,
  multiplierOf: (skill: string) => number | undefined, hasLegacyLayer?: boolean): SkillButtonBuff[] {
  const suppressed = new Set(operatorAlternativeGroups(buffs).flatMap((group) => group.slice(1)));
  if (suppressed.size) buffs = buffs.filter((buff) => !suppressed.has(buff));
  if (!buffs.some((buff) => buff.manualEffects?.length)) return buffs;
  const effects = buffs.flatMap((card) => (card.manualEffects ?? []).flatMap((rule) => {
    if (rule.requiresBuffEffectId && !buffs.some((entry) => entry.ownerCharacterId === card.ownerCharacterId && operatorEffectId(entry) === rule.requiresBuffEffectId)) return [];
    if (rule.skipWhenLegacyLayer && hasLegacyLayer) return [];
    const value = rule.sourceSkill ? (actor === card.ownerCharacterId ? multiplierOf(rule.sourceSkill) : undefined) : rule.value;
    return value === undefined ? [] : [{ card, rule: { ...rule, value } }];
  }));
  const strongestSmash = effects.filter(({rule}) => rule.field === 'smashMultiplier')
    .sort((a,b) => b.rule.value - a.rule.value)[0];
  return buffs.map((card) => {
    if (card.manualEffects?.length) {
      const rules = effects.filter((source) => source.card === card).map((source) => source.rule);
      if (strongestSmash?.card === card) return { ...card, manualEffects: rules, type: 'multiplierBonus', value:0, multiplier:{ coefficient: strongestSmash.rule.value } };
      // A displayed selector affects only the declared targets, never the host action's common damage zones.
      return { ...card, manualEffects: rules, type:undefined, value:undefined, multiplier:undefined };
    }
    const ownRules = effects.filter((source) => source.card.ownerCharacterId === card.ownerCharacterId).map((source) => source.rule);
    const target = ownRules.filter((rule) => rule.buffEffectId === operatorEffectId(card));
    if (card.extraHitConfig) {
      const config = { ...card.extraHitConfig };
      config.baseMultiplier = manualValue(config.baseMultiplier,target.filter((rule) => rule.field === 'extraHitMultiplier'));
      if (config.mingheThunder) {
        const thunder = { ...config.mingheThunder };
        thunder.artsPerPoint = manualValue(thunder.artsPerPoint,ownRules.filter((rule) => rule.field === 'thunderArtsPerPoint'));
        const nearby = ownRules.filter((rule) => rule.field === 'thunderNearbyFactor');
        if (nearby.length) thunder.nearbyFactor = manualValue(thunder.nearbyFactor ?? 1,nearby);
        config.mingheThunder = thunder;
      }
      return { ...card,extraHitConfig:config };
    }
    const modifiers = target.filter((rule) => rule.field === 'value');
    return typeof card.value === 'number' && modifiers.length ? { ...card, value:manualValue(card.value,modifiers) } : card;
  });
}

export function manualHit(hit: ResolvedHitTemplate, actor: string, skill: string, buffs: SkillButtonBuff[]): ResolvedHitTemplate {
  const rules = buffs.filter((card) => card.ownerCharacterId === actor).flatMap((card) =>
    (card.manualEffects ?? []).filter((rule) => rule.field === 'multiplier' && rule.skill === skill && (!rule.hitKey || rule.hitKey === hit.key)));
  return rules.length ? { ...hit, multiplier:manualValue(hit.multiplier,rules) } : hit;
}

export function inkRateBonus(buffs: readonly SkillButtonBuff[], actor: string, skillId?: string): number {
  if (!isInkSettlement(actor, skillId)) return 0;
  return manualValue(0, buffs.filter((card) => card.ownerCharacterId === actor).flatMap((card) =>
    (card.manualEffects ?? []).filter((rule) => rule.field === 'inkRate' && (!rule.skill || rule.skill === skillId))));
}
