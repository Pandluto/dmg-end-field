import { getCharacterConfig, getCharacterComputed } from '../../utils/storage';
import { MINGHE_ID, type MinghePanel } from '../calculators/mingheManualBuffs';

export function readMingheConfiguredPanel(): MinghePanel | undefined {
  const config = getCharacterConfig(MINGHE_ID);
  const panel = config?.panelSnapshot;
  return panel ? { base:getCharacterComputed(MINGHE_ID)?.panel, atk: panel.atk, sourceSkill: panel.sourceSkill, damageBonus: config?.infoSnap ?? undefined } : undefined;
}
