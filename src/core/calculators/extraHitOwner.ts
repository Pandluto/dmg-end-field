import type { DamageBonusSnapshot, SkillButtonBuff } from '../../types/storage';
import { getBuffTypeRegistryEntry } from '../domain/buffTypeRegistry';
import type { SkillDamagePanel } from './skillDamage.types';

export type ExtraHitOwnerPanel = SkillDamagePanel & { damageBonus?: DamageBonusSnapshot };
export type ExtraHitOwnerPanels = Partial<Record<string, ExtraHitOwnerPanel>>;

export function extraHitPanelOwner(buff: SkillButtonBuff, actor: string): string | undefined {
  return buff.extraHitConfig?.useOwnerPanel && buff.ownerCharacterId !== actor ? buff.ownerCharacterId : undefined;
}

export function affectsIndependentOwnerHit(buff: SkillButtonBuff): boolean {
  const zone = getBuffTypeRegistryEntry(buff.type)?.zone;
  return zone === 'fragile' || zone === 'amplify' || zone === 'vulnerability' || buff.type === 'imbalanceDmgBonus'
    || /Corrosion$|ResistanceIgnore$/i.test(buff.type || '');
}
