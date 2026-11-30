import { getCharacterConfig, getCharacterComputed } from '../../utils/storage';
import { MINGHE_ID, type MinghePanel } from '../calculators/mingheManualBuffs';
import { extraHitPanelOwner, type ExtraHitOwnerPanels } from '../calculators/extraHitOwner';
import type { SkillButtonBuff } from '../../types/storage';

export function readConfiguredExtraHitOwners(buffs: SkillButtonBuff[], actor: string): ExtraHitOwnerPanels {
  const owners = new Set(buffs.map((buff) => extraHitPanelOwner(buff, actor)).filter(Boolean));
  const panels: ExtraHitOwnerPanels = {};
  for (const id of owners) {
    if (!id) continue;
    const config = getCharacterConfig(id);
    if (!config?.panelSnapshot) continue;
    const { atk, critRate, critDmg } = config.panelSnapshot;
    panels[id] = { atk, critRate: critRate ?? 0.05, critDmg: critDmg ?? 0.5, damageBonus: config.infoSnap ?? undefined };
  }
  return panels;
}

export function readMingheConfiguredPanel(): MinghePanel | undefined {
  const config = getCharacterConfig(MINGHE_ID);
  const panel = config?.panelSnapshot;
  return panel ? { base:getCharacterComputed(MINGHE_ID)?.panel, atk: panel.atk, sourceSkill: panel.sourceSkill, damageBonus: config?.infoSnap ?? undefined } : undefined;
}
