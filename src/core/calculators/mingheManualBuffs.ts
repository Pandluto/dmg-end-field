import type { BuffExtraHitConfig } from '../domain/buff';
import type { DamageBonusSnapshot, SkillButtonBuff } from '../../types/storage';
import { getBuffTypeRegistryEntry } from '../domain/buffTypeRegistry';
import { calculateBuffedPanel, getBuffEffectiveValue } from './buffCalculator';
import type { SkillDamagePanelBase } from './skillDamage.types';

export const MINGHE_ID = 'chr_0037_minghe';
export interface MinghePanel {
  atk: number;
  sourceSkill: number;
  base?: SkillDamagePanelBase;
  damageBonus?: DamageBonusSnapshot;
}

export function sourceArtsAtButton(arts: number, actor: string, buffs: SkillButtonBuff[], counts: Record<string, number> = {}): number {
  return buffs.reduce((total, buff) => {
    if (buff.type !== 'sourceSkillBoost' || buff.manualEffects?.length) return total;
    const description = [buff.id, buff.name, buff.displayName, buff.description, buff.condition].join(' ');
    const affectsTeam = /霆曦宴夜|bronze-thunder-source-skill|全队|全体(?:队友|干员)|所有(?:队友|干员)/.test(description);
    return actor === MINGHE_ID || affectsTeam || (buff.manualOperatorCard && buff.ownerCharacterId === MINGHE_ID) ? total + getBuffEffectiveValue(buff, counts) : total;
  }, arts);
}

export function sourceAttackAtButton(panel: MinghePanel, actor: string, buffs: SkillButtonBuff[], counts: Record<string, number>, actorAttack?: number): number {
  if (actor === MINGHE_ID) return actorAttack ?? panel.atk;
  const ownerStats = buffs.filter((buff) => buff.manualOperatorCard && buff.ownerCharacterId === MINGHE_ID
    && !buff.manualEffects?.length && ['willBoost', 'strengthBoost', 'agilityBoost', 'intelligenceBoost', 'flatAtk', 'atkPercentBoost'].includes(buff.type ?? ''));
  if (!panel.base || !ownerStats.length) return panel.atk;
  return panel.atk + calculateBuffedPanel(panel.base,ownerStats,counts).atk - calculateBuffedPanel(panel.base,[],counts).atk;
}

export function isMingheSmashBonus(buff: SkillButtonBuff): boolean {
  if (buff.manualEffects) return buff.manualEffects.some((effect) => effect.field === 'smashMultiplier') && !!buff.multiplier;
  return [buff.id, buff.name, buff.displayName].some((name) => /minghe-smash-boost-|殷雷[·・]猛击增伤/.test(name || ''));
}

/** Buffs on an ally's attack can change the target, but do not become Minghe's offensive stats. */
export function appliesToThunder(buff: SkillButtonBuff, actor: string): boolean {
  const zone = getBuffTypeRegistryEntry(buff.type)?.zone;
  if (zone === 'damageBonus') {
    return actor === MINGHE_ID || ((buff.ownerCharacterId === MINGHE_ID || buff.sourceName === '明河')
      && /流霆逐风/.test(buff.displayName || buff.name));
  }
  return zone === 'fragile' || zone === 'amplify' || zone === 'vulnerability'
    || buff.type === 'imbalanceDmgBonus' || /Corrosion$|ResistanceIgnore$/i.test(buff.type || '');
}

export function mingheThunderBase(config: BuffExtraHitConfig, layers: number, panel: MinghePanel | undefined) {
  const card = config.mingheThunder;
  if (!card) return undefined;
  const count = Math.max(1, Math.min(12, Math.trunc(layers) || 1));
  const arts = Math.max(0, panel?.sourceSkill ?? 0);
  const sourceSkillZone = 1 + arts * card.artsPerPoint;
  const multiplier = config.baseMultiplier * count * sourceSkillZone * (card.nearbyFactor ?? 1);
  const atk = panel?.atk ?? 0;
  const baseDamage = atk * multiplier;
  const splash = card.nearbyFactor === undefined ? '' : ` × ${card.nearbyFactor}（旁目标）`;
  const formula = panel
    ? `明河攻击 ${atk.toFixed(1)} × ${count} 层 × ${config.baseMultiplier} × (1 + ${arts.toFixed(1)} × ${card.artsPerPoint})${splash} = ${baseDamage.toFixed(1)}`
    : '请在队伍中配置明河的攻击与源石技艺。';
  return { count, arts, atk, sourceSkillZone, multiplier, baseDamage, formula };
}
