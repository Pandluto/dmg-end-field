/**
 * SkillButton Repository
 * 负责 def.skill-button.v1 的读写，并维持 timeline Buff 镜像写入不变量
 * 不依赖 React，不写业务规则
 */

import { STORAGE_KEYS } from '../../constants/storage-keys';
import { HitResistanceInput, PersistedSkillButton, SkillButtonAnomalyConfig, SkillButtonTable } from '../../types/storage';
import { safeSessionStorage } from '../../utils/storage';
import { synchronizeTimelineButtonBuffMirrors } from '../domain/timelineButtonBuffMirror';
import { loadTimelineData, saveTimelineData } from './timelineRepository';
import { normalizeCombatFacts } from '../calculators/timelineMechanics';

function normalizeResistanceInput(input: unknown): HitResistanceInput {
  const record = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const readNumber = (key: keyof HitResistanceInput): number | undefined => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  };

  return {
    physicalResistance: readNumber('physicalResistance') ?? 0,
    fireResistance: readNumber('fireResistance') ?? 0,
    electricResistance: readNumber('electricResistance') ?? 0,
    iceResistance: readNumber('iceResistance') ?? 0,
    natureResistance: readNumber('natureResistance') ?? 0,
  };
}

function normalizeSkillButton(button: PersistedSkillButton): PersistedSkillButton {
  const legacyButton = button as PersistedSkillButton & {
    panelSnapshot?: PersistedSkillButton['runtimeSnapshot'];
  };
  const { panelSnapshot: _legacyPanelSnapshot, combatFacts: storedFacts, ...buttonWithoutLegacySnapshot } = legacyButton;
  const combatFacts = normalizeCombatFacts(storedFacts);
  const anomalyConfig = (button.anomalyConfig ?? {}) as {
    selectedStatuses?: SkillButtonAnomalyConfig['selectedStatuses'];
    selectedStates?: SkillButtonAnomalyConfig['selectedStatuses'];
    selectedDamages?: SkillButtonAnomalyConfig['selectedDamages'];
    selectedStateSnapshotIds?: unknown[];
  };
  const selectedBuff = Array.isArray(button.selectedBuff) ? button.selectedBuff : [];
  const buffStackCounts = Object.fromEntries(
    Object.entries(button.buffStackCounts ?? {}).filter((entry): entry is [string, number] => (
      typeof entry[0] === 'string' && typeof entry[1] === 'number' && Number.isFinite(entry[1])
    )),
  );
  const manualDisabledBuffIdsBySegmentKey = Object.fromEntries(
    Object.entries(button.panelConfig?.manualDisabledBuffIdsBySegmentKey ?? {}).map(([segmentKey, buffIds]) => [
      segmentKey,
      Array.isArray(buffIds) ? buffIds : [],
    ])
  );
  const manualDisabledHitKeys = Array.isArray(button.panelConfig?.manualDisabledHitKeys)
    ? button.panelConfig.manualDisabledHitKeys.filter((hitKey): hitKey is string => typeof hitKey === 'string')
    : [];
  const globallyDisabledBuffIds = Array.isArray(button.panelConfig?.globallyDisabledBuffIds)
    ? button.panelConfig.globallyDisabledBuffIds.filter((buffId): buffId is string => typeof buffId === 'string')
    : [];
  const manualBuffStackCountsBySegmentKey = Object.fromEntries(
    Object.entries(button.panelConfig?.manualBuffStackCountsBySegmentKey ?? {}).map(([segmentKey, stackCounts]) => [
      segmentKey,
      Object.fromEntries(
        Object.entries(stackCounts ?? {}).filter((entry): entry is [string, number] => (
          typeof entry[0] === 'string' && typeof entry[1] === 'number' && Number.isFinite(entry[1])
        ))
      ),
    ])
  );
  const singleHitBuffTargetByBuffId = Object.fromEntries(
    Object.entries(button.panelConfig?.singleHitBuffTargetByBuffId ?? {})
      .filter((entry): entry is [string, string | null] => (
        entry[1] === null || typeof entry[1] === 'string'
      )),
  );

  return {
    ...buttonWithoutLegacySnapshot,
    ...(combatFacts && { combatFacts }),
    characterId: button.characterId || button.characterName,
    selectedBuff,
    buffStackCounts,
    anomalyConfig: {
      selectedStatuses: Array.isArray(anomalyConfig.selectedStatuses)
        ? anomalyConfig.selectedStatuses
        : Array.isArray(anomalyConfig.selectedStates)
          ? anomalyConfig.selectedStates
          : [],
      selectedDamages: Array.isArray(anomalyConfig.selectedDamages) ? anomalyConfig.selectedDamages : [],
      selectedStateSnapshotIds: Array.isArray(anomalyConfig.selectedStateSnapshotIds)
        ? anomalyConfig.selectedStateSnapshotIds
          .filter((id): id is number => typeof id === 'number')
        : [],
    },
    resistanceConfig: {
      targetResistance: normalizeResistanceInput(button.resistanceConfig?.targetResistance),
    },
    panelConfig: button.panelConfig
      ? {
          ...button.panelConfig,
          selectedBuff: Array.isArray(button.panelConfig.selectedBuff) ? button.panelConfig.selectedBuff : [...selectedBuff],
          globallyDisabledBuffIds,
          manualDisabledBuffIdsBySegmentKey,
          manualBuffStackCountsBySegmentKey,
          manualDisabledHitKeys,
          singleHitBuffTargetByBuffId,
        }
      : {
          selectedBuff: [...selectedBuff],
          globallyDisabledBuffIds: [],
          manualDisabledBuffIdsBySegmentKey: {},
          manualBuffStackCountsBySegmentKey: {},
          manualDisabledHitKeys: [],
          singleHitBuffTargetByBuffId: {},
        },
    runtimeSnapshot: button.runtimeSnapshot ?? legacyButton.panelSnapshot ?? null,
  };
}

/**
 * 获取 skill-button 总表
 */
export function getSkillButtonTable(): SkillButtonTable {
  const raw = safeSessionStorage.getItem(STORAGE_KEYS.SKILL_BUTTON_TABLE);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as SkillButtonTable;
    const normalized = Object.fromEntries(
      Object.entries(parsed).map(([buttonId, button]) => [
        buttonId,
        normalizeSkillButton(button),
      ])
    );
    if (JSON.stringify(normalized) !== raw) {
      safeSessionStorage.setItem(STORAGE_KEYS.SKILL_BUTTON_TABLE, JSON.stringify(normalized));
    }
    return normalized;
  } catch {
    return {};
  }
}

/**
 * 设置 skill-button 总表
 */
export function setSkillButtonTable(table: SkillButtonTable): void {
  safeSessionStorage.setItem(STORAGE_KEYS.SKILL_BUTTON_TABLE, JSON.stringify(table));
  const timelineData = loadTimelineData();
  if (!timelineData) return;
  const synchronized = synchronizeTimelineButtonBuffMirrors(timelineData, table);
  if (synchronized.changed) saveTimelineData(synchronized.timelineData);
}

/**
 * 根据 ID 获取单个 button
 */
export function getSkillButtonById(buttonId: string): PersistedSkillButton | null {
  const table = getSkillButtonTable();
  return table[buttonId] ?? null;
}

/**
 * 插入或更新单个 button
 */
export function upsertSkillButton(button: PersistedSkillButton): void {
  const table = getSkillButtonTable();
  table[button.id] = {
    ...normalizeSkillButton(button),
    updatedAt: Date.now(),
  };
  setSkillButtonTable(table);
}

/**
 * 根据 ID 删除 button
 */
export function removeSkillButtonById(buttonId: string): void {
  const table = getSkillButtonTable();
  delete table[buttonId];
  setSkillButtonTable(table);
}
