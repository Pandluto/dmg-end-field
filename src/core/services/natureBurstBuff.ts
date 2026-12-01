import type { SkillButtonBuff } from '../../types/storage';
import type { BuffExtraHitConfig } from '../domain/buff';

type NamedBuff = Pick<SkillButtonBuff, 'name' | 'type' | 'target'> & { id?: string };

function isArrowfieldFragility(buff: NamedBuff): boolean {
  const key = buff.id?.startsWith('mobile-operator:') ? buff.id : buff.name;
  const effectId = key.slice(key.lastIndexOf(':') + 1);
  return buff.type === 'natureFragile' &&
    (effectId === 'tifuluosi-chain-nature-burst-fragile' || effectId === 'tifuluosi-p3-nature-burst-fragile');
}

// Apply this when mounting a new Buff. Existing saved definitions keep their targets.
export function targetArrowfieldFragility<T extends NamedBuff>(buff: T): T {
  return isArrowfieldFragility(buff) ? { ...buff, target: { mode: 'natureBurst' } } : buff;
}

export function isLegacyArrowfieldFragility(buff: NamedBuff): boolean {
  return isArrowfieldFragility(buff) && buff.target?.mode !== 'natureBurst';
}

export function appliesToNatureBurstScope(buff: Pick<SkillButtonBuff, 'target'>, isNatureBurst: boolean): boolean {
  return buff.target?.mode !== 'natureBurst' || isNatureBurst;
}

export function isNatureBurstAnomaly(key: string, element: string): boolean {
  return key === 'magic-burst' && element === 'nature';
}

export function isNatureBurstExtraHit(config: BuffExtraHitConfig): boolean {
  return config.damageType === 'nature' && config.formulaMode === 'sourceSkill' && config.levelCurve === 'artsBurst';
}
