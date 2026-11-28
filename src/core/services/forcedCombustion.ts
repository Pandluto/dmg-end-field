import type { PersistedAnomalyCard, SkillButtonBuff } from '../../types/storage';

/** The skill applies the burning status directly. Its ticking damage uses the ordinary burn calculation. */
export function forcedBurnCards(buffs: readonly SkillButtonBuff[]): PersistedAnomalyCard[] {
  return buffs.flatMap(buff => {
    const config = buff.extraHitConfig;
    if (config?.trigger !== 'forcedCombustion' || !config.durationSeconds) return [];
    return [{
      id: 'forced-burn-' + buff.id, key: 'burn', label: buff.displayName || '强制燃烧',
      kind: 'damage', category: 'magic', level: 1, sourceCharacterId: buff.ownerCharacterId,
      durationSeconds: config.durationSeconds, includeDotInTotal: true, burnDamageMode: 'splitDot',
      primaryText: '强制燃烧', secondaryText: '直接施加燃烧状态', selectedBuffIds: [],
    }];
  });
}
