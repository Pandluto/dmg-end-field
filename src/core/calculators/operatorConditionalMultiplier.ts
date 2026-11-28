import type { SkillButtonBuff } from '../../types/storage';
import type { ResolvedHitTemplate } from './skillDamage.types';

const SUI = 'chr_0036_jsspsi';
const MINGHE = 'chr_0037_minghe';
const PURRCHE = 'chr_0038_purrche';
const SWEETPIE = 'chr_0040_sweetpie';

const layerBuffs = [
  { operatorId: SUI, skill: 'skill-E-1', legacySkill: 'skill-E-2', effectId: 'sui-infliction-per-layer' },
  { operatorId: SWEETPIE, skill: 'skill-B-1', legacySkill: 'skill-B-2', effectId: 'sweetpie-fervor-per-layer' },
  { operatorId: 'luoxi', skill: 'skill-E-2', legacySkill: 'skill-E-3', effectId: 'luoxi-infliction-per-layer' },
];

const purrcheGifts = [
  { effectId: 'purrche-ultimate-bomb', sourceSkill: 'skill-Q-1' },
  { effectId: 'purrche-ultimate-craft', sourceSkill: 'skill-Q-2' },
  { effectId: 'purrche-ultimate-special-gift', sourceSkill: 'skill-Q-3' },
];

function potentialRank(value?: string): number {
  return value === '满潜' ? 5 : Number.parseInt(value ?? '', 10) || 0;
}

function operatorEffectId(buff: SkillButtonBuff): string {
  const key = buff.id.startsWith('mobile-operator:') ? buff.id : buff.name;
  return key.slice(key.lastIndexOf(':') + 1);
}

export function isSweetpieWeaponReturnBuff(buff: SkillButtonBuff): boolean {
  if (buff.ownerCharacterId !== SWEETPIE || buff.type !== 'magicDmgBonus') return false;
  const effectId = operatorEffectId(buff);
  return effectId === 'weapon-return' || effectId === 'talent-1-2-weapon-return';
}

export function isLegacyOperatorConditionalSkill(operatorId: string, skillId: string | undefined): boolean {
  return (operatorId === 'kamiao' && skillId === 'skill-E-2')
    || (operatorId === PURRCHE && /^(skill-Q-[123])$/.test(skillId ?? ''))
    || layerBuffs.some((rule) => rule.operatorId === operatorId && rule.legacySkill === skillId);
}

interface ConfiguredSkill {
  operatorId: string;
  runtimeSkillId: string;
  potential?: string;
  legacyLayerActionPresent?: boolean;
  multiplierOf: (skillId: string) => number | undefined;
}

/** Level choices change the buff value, while the existing buff controls own the layer count. */
export function resolveOperatorActionBuffs(buffs: SkillButtonBuff[], scope: ConfiguredSkill): SkillButtonBuff[] {
  const { operatorId, runtimeSkillId, potential, legacyLayerActionPresent, multiplierOf } = scope;
  const rank = potentialRank(potential);
  return buffs.flatMap((buff) => {
    const effectId = operatorEffectId(buff);
    const layer = layerBuffs.find((rule) => rule.effectId === effectId);
    if (layer) {
      if (layer.operatorId !== operatorId || layer.skill !== runtimeSkillId || legacyLayerActionPresent) return [];
      const value = multiplierOf(layer.legacySkill) ?? buff.value ?? 0;
      const factor = operatorId === SUI && rank >= 5 ? 1.15 : operatorId === SWEETPIE && rank >= 3 ? 1.2 : 1;
      return [{ ...buff, value: value * factor }];
    }
    const gift = purrcheGifts.find((rule) => rule.effectId === effectId);
    if (!gift) return [buff];
    if (operatorId !== PURRCHE || runtimeSkillId !== 'skill-Q-4' || !buff.extraHitConfig) return [];
    const value = multiplierOf(gift.sourceSkill) ?? buff.extraHitConfig.baseMultiplier;
    const factor = gift.sourceSkill === 'skill-Q-3' && rank >= 5 ? 1.2 : 1;
    return [{ ...buff, extraHitConfig: { ...buff.extraHitConfig, baseMultiplier: value * factor } }];
  });
}

export function resolveOperatorActionHits(hits: ResolvedHitTemplate[], scope: ConfiguredSkill, sprintHits?: number): ResolvedHitTemplate[] {
  const { operatorId, runtimeSkillId, potential, legacyLayerActionPresent, multiplierOf } = scope;
  const rank = potentialRank(potential);
  let factor = 1;
  let firstHitBonus = 0;
  if (operatorId === SUI) {
    if (runtimeSkillId === 'skill-Q-1' && rank >= 3) factor = 1.2;
    if (runtimeSkillId === 'skill-E-1' && rank >= 5) {
      factor = 1.15;
      if (!legacyLayerActionPresent) firstHitBonus = multiplierOf('skill-E-2') ?? 0;
    }
  }
  if (operatorId === SWEETPIE && ((runtimeSkillId === 'skill-Q-1' && rank >= 3)
    || (runtimeSkillId === 'skill-E-1' && rank >= 5))) factor = 1.2;
  if (operatorId === PURRCHE && runtimeSkillId === 'skill-E-1' && rank >= 3) factor = 1.2;
  const sprintScale = operatorId === MINGHE && runtimeSkillId === 'skill-Q-1' && sprintHits !== undefined
    ? Math.max(0, Math.min(7, sprintHits)) / 7 : 1;
  if (factor === 1 && firstHitBonus === 0 && sprintScale === 1) return hits;
  return hits.map((hit, index) => ({
    ...hit,
    multiplier: index === 0 ? (hit.multiplier * sprintScale + firstHitBonus) * factor : hit.multiplier * factor,
  }));
}

export function resolveOperatorPotentialBuffs(buffs: SkillButtonBuff[], potentialOf: (characterId: string) => string | undefined): SkillButtonBuff[] {
  return buffs.map((buff) => {
    const owner = buff.ownerCharacterId;
    if (!owner || typeof buff.value !== 'number') return buff;
    const suffix = operatorEffectId(buff);
    const rank = potentialRank(potentialOf(owner));
    if (owner === SUI && rank >= 3 && /^ultimate-(ice|fire)-amp-m3$/.test(suffix)) return { ...buff, value: buff.value * 1.2 };
    if (owner === PURRCHE && rank >= 5 && suffix === 'special-gift-vulnerability-m3') return { ...buff, value: buff.value * 1.2 };
    if (rank >= 1 && (isSweetpieWeaponReturnBuff(buff)
      || (owner === SWEETPIE && /^(?:weapon-return|talent-1-2)-(?:arts|nature)$/.test(suffix)))) return { ...buff, value: buff.value + 0.02 };
    if (owner === MINGHE && rank >= 5 && (suffix === 'bronze-thunder-source-skill' || suffix === 'talent-2-1-source-skill')) return { ...buff, value: buff.value + 15 };
    return buff;
  });
}
