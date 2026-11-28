import type { BuffExtraHitConfig } from '../domain/buff';

/** The user assigns each follow-up and its count. Only the damage rank comes from the ultimate. */
export function resolveFollowUpBuffs<T extends { extraHitConfig?: BuffExtraHitConfig }>(
  buffs: readonly T[], skillType: string, ultimateLevel: string,
): T[] {
  return buffs.flatMap<T>(buff => {
    const config = buff.extraHitConfig;
    if (config?.trigger !== 'normalAttack') return [buff];
    const multiplier = config.levels?.[ultimateLevel];
    if (skillType !== 'A' || multiplier === undefined) return [];
    return [{ ...buff, extraHitConfig: { ...config, baseMultiplier: multiplier } }];
  });
}
