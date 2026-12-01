import { inkRateBonus } from '../calculators/manualOperatorBuffs';
import type { SkillButton as RuntimeSkillButton, SkillType } from '../../types';
import type { DamageBonusSnapshot, PersistedAnomalyCard, PersistedSkillButton, SkillButtonBuff } from '../../types/storage';
import type { DamageReportSourceFilter, RdpsAttributionSummary } from './rdpsAttribution.types';
import { buildRdpsSourceKey } from './rdpsAttribution.types';
import { computeRdpsAttribution } from './rdpsContributionService';
import { getSelectedCharacterIds } from '../../utils/storage';
import { getCandidateBuffList } from '../repositories/candidateBuffRepository';
import { getOperatorConfigPageCache } from '../repositories/operatorConfigRepository';
import { forcedBurnCards } from './forcedCombustion';
import { appliesToNatureBurstScope, isNatureBurstAnomaly, isNatureBurstExtraHit } from './natureBurstBuff';
import {
  buffApplicationKeyOf,
  buildRdpsResolutionContext,
  sourceKeyFromSidecar,
  type RdpsResolutionContext,
} from './rdpsSourceResolutionContext';
import type { RdpsSourceSidecar } from './rdpsSourceResolution.types';
import type { AnomalyStateSnapshot } from '../../types/storage';
import { getCharacterComputed, getCharacterConfig, getCharacterInput, getRuntimeOperatorTemplateById } from '../../utils/storage';
import { getBuffById, getSkillButtonTable, loadTimelineData } from '../repositories';
import { resolveDesktopOperatorActionBuffs, resolveSkillDamageTemplate } from './skillDamageTemplateResolver';
import { calculateSkillButtonDamageV2 } from '../calculators/skillButtonDamageCalculatorV2';
import { MINGHE_ID, appliesToThunder, isMingheSmashBonus, mingheThunderBase, sourceArtsAtButton, sourceAttackAtButton, type MinghePanel } from '../calculators/mingheManualBuffs';
import { readConfiguredExtraHitOwners, readMingheConfiguredPanel } from './mingheConfiguredPanel';
import { affectsIndependentOwnerHit, extraHitPanelOwner, type ExtraHitOwnerPanels } from '../calculators/extraHitOwner';
import { loadLocalOperatorDraftMap } from './localOperatorAdapter';
import { buildAnomalyStateDerivedBuffs, buildAnomalyStateSnapshotBuffs } from './anomalyStateBuffs';
import { getAnomalyStateSnapshotsByIds } from './anomalyStateSnapshotStorage';
import {
  calculateAmplifyRate,
  calculateBuffedPanel,
  calculateBuffTotals,
  calculateElementDmgBonus,
  calculateFragileRate,
  calculateResistanceZone,
  calculateSkillDmgBonus,
  calculateVulnerabilityRate,
} from '../calculators/buffCalculator';
import type { ResistanceZoneResult } from '../calculators/buffCalculator';
import type { BuffContribution, ZoneCalculationResult } from '../calculators/buffZoneCalculator';
import { compareTimelineChronology } from '../domain/timelineChronology';
import { resolveFollowUpBuffs } from './followUpAttacks';
import { isInkSettlement, replayTimelineMechanics, type MechanicAction, type MechanicReplay } from '../calculators/timelineMechanics';
import { summarizeDamageReportElements, type DamageReportElementRow } from './damageReportElements';
import { isLegacyOperatorConditionalSkill } from '../calculators/operatorConditionalMultiplier';
import { readCatalogItem } from '../../platform/data/officialCatalog';
import { resolveExtraHitBaseScaling, resolveSpecialDamageLevelCoefficient } from './buffExtraHit';
import {
  isSingleHitMultiplierBonusBuff,
  resolveSingleHitMultiplierBonusTargets,
  type SingleHitBuffTargetByBuffId,
} from './singleHitMultiplierBonus';

export interface DamageReportBuffRow {
  id: string;
  traceId: string;
  name: string;
  effect: string;
  type?: string;
  zone?: BuffContribution['zone'];
  rawValue?: number;
  runtimeCoefficient?: number;
  effectiveValue?: number;
  multiplierCoefficient?: number;
  multiplier?: boolean;
  /** RDPS 归因元数据：展示用来源名，不参与分组。 */
  sourceName?: string;
  /** RDPS 归因主键的一部分；缺失时不得按名称推断。 */
  ownerCharacterId?: string;
  /** 原始配置域；异常快照/连击派生 Buff 显式映射为 operator。 */
  ownerBuffDomain?: 'operator' | 'weapon' | 'equipment';
  /** 诊断与后续细分用，不作为图 3 / 图 4 当前分组层级。 */
  ownerBuffGroup?: 'talent' | 'potential' | 'skill' | 'weaponSkill' | 'threePiece';
}

export interface DamageReportZoneRow {
  key: BuffContribution['zone'];
  additiveTotal: number;
  multiplierProduct: number;
  finalValue: number;
}

export interface DamageReportHitRow {
  id: string;
  title: string;
  sourceKind: 'normal' | 'anomaly' | 'extraHit';
  damageSourceLabel: string;
  skillTypeLabel: string;
  elementLabel: string;
  damage: number;
  expected: number;
  nonCrit: number;
  crit?: number;
  hitKey?: string;
  resistanceZone: number;
  resistance: ResistanceZoneResult;
  buffs: DamageReportBuffRow[];
  zones?: DamageReportZoneRow[];
}

export interface DamageReportButtonRow {
  id: string;
  characterId: string;
  groupLabel: string;
  orderLabel: string;
  characterName: string;
  skillName: string;
  skillType: string;
  damage: number;
  expected: number;
  nonCrit: number;
  share: number;
  hits: DamageReportHitRow[];
}

export interface DamageReportCharacterRow {
  characterId: string;
  characterName: string;
  weaponName: string;
  weaponPotentialMode: string;
  level: number | null;
  skillLevels: string[];
  attributeLines: string[];
  equipmentLines: string[];
  skills: Array<{
    id: string;
    title: string;
    meta: string;
    hitLines: string[];
  }>;
}

export interface DamageReportSnapshot {
  generatedAt: number;
  totalDamage: number;
  totalExpected: number;
  totalNonCrit: number;
  buttonCount: number;
  buttons: DamageReportButtonRow[];
  characters: DamageReportCharacterRow[];
  byElement?: DamageReportElementRow[];
  mechanics?: Pick<MechanicReplay, 'events'>;
  /** RDPS 归因结果；仅 includeRdps 开启时填充。 */
  rdps?: RdpsAttributionSummary;
}

export interface DamageReportSnapshotOptions {
  timelineData?: NonNullable<ReturnType<typeof loadTimelineData>>;
  buttonIds?: Iterable<string>;
  /** 是否执行 RDPS 归因（默认 false；只有桌面报表页开启）。 */
  includeRdps?: boolean;
}

const EMPTY_DAMAGE_BONUS: DamageBonusSnapshot = {
  physicalDmgBonus: 0,
  fireDmgBonus: 0,
  electricDmgBonus: 0,
  iceDmgBonus: 0,
  natureDmgBonus: 0,
  magicDmgBonus: 0,
  normalAttackDmgBonus: 0,
  dotDmgBonus: 0,
  skillDmgBonus: 0,
  chainSkillDmgBonus: 0,
  ultimateDmgBonus: 0,
  allSkillDmgBonus: 0,
  imbalanceDmgBonus: 0,
  allDmgBonus: 0,
};

const LOCAL_BUFF_LIBRARY_KEY = 'def.buff-editor.library.v1';

function isModifierBuff(buff: SkillButtonBuff): boolean {
  return buff.effectKind !== 'extraHit';
}

/** 默认来源键：ownerCharacterId + ownerBuffDomain；缺一不可归因。 */
function defaultSourceKeyOf(buff: SkillButtonBuff): string | null {
  if (typeof buff.ownerCharacterId !== 'string' || !buff.ownerCharacterId.trim()) return null;
  const domain = buff.ownerBuffDomain;
  if (domain !== 'operator' && domain !== 'weapon' && domain !== 'equipment') return null;
  return buildRdpsSourceKey(buff.ownerCharacterId, domain);
}

/**
 * RDPS 来源过滤：只保留"来源在启用集合内"的可归因 Buff；Owen 世界默认
 * 保留无 owner Buff，直接伤害基线可以显式关闭它们；失衡按严格口径过滤。
 */
function applySourceFilter(buffs: SkillButtonBuff[], filter: DamageReportSourceFilter | undefined): SkillButtonBuff[] {
  if (!filter) return buffs;
  return buffs.filter((buff) => {
    if (filter.imbalanceEnabled === false && buff.type === 'imbalanceDmgBonus') return false;
    if (filter.enabledSourceKeys === undefined || filter.enabledSourceKeys === null) return true;
    const key = filter.sourceKeyOf ? filter.sourceKeyOf(buff) : defaultSourceKeyOf(buff);
    if (key === null) return filter.unattributedBuffsEnabled !== false;
    return filter.enabledSourceKeys.has(key);
  });
}

function isExtraHitBuff(buff: SkillButtonBuff): buff is SkillButtonBuff & { effectKind: 'extraHit'; extraHitConfig: NonNullable<SkillButtonBuff['extraHitConfig']> } {
  return buff.effectKind === 'extraHit' && !!buff.extraHitConfig;
}

function formatBuffEffect(buff: SkillButtonBuff): string {
  if (buff.description?.trim()) {
    return buff.description.trim();
  }
  if (buff.multiplier) {
    return `${buff.type || 'multiplier'}: ×${buff.multiplier.coefficient}`;
  }
  if (buff.type && typeof buff.value === 'number') {
    return `${buff.type}: ${buff.value}`;
  }
  if (buff.type) {
    return buff.type;
  }
  return '无';
}

type LocalBuffLibraryRecord = Record<string, {
  id?: string;
  name?: string;
  sourceName?: string;
  items?: Record<string, {
    id?: string;
    name?: string;
    sourceName?: string;
    effects?: Record<string, {
      id?: string;
      displayName?: string;
      name?: string;
      type?: string;
      value?: number;
      description?: string;
      condition?: string;
      sourceName?: string;
      source?: string;
      level?: string;
      effectKind?: 'modifier' | 'extraHit';
      extraHitConfig?: SkillButtonBuff['extraHitConfig'];
    }>;
  }>;
}>;

function buildLocalBuffIdentity(buff: Pick<SkillButtonBuff, 'displayName' | 'name' | 'type' | 'value' | 'description' | 'condition' | 'sourceName' | 'source' | 'level' | 'effectKind' | 'extraHitConfig'>): string {
  return JSON.stringify({
    displayName: buff.displayName || '',
    name: buff.name || '',
    type: buff.type || '',
    value: typeof buff.value === 'number' ? buff.value : null,
    description: buff.description || '',
    condition: buff.condition || '',
    sourceName: buff.sourceName || '',
    source: buff.source || '',
    level: buff.level || '',
    effectKind: buff.effectKind || 'modifier',
    extraHitConfig: buff.extraHitConfig || null,
  });
}

function resolveLocalLibraryTraceId(buff: SkillButtonBuff): string | null {
  if (typeof window === 'undefined' || buff.source !== 'local_custom') {
    return null;
  }

  try {
    const raw = readCatalogItem(LOCAL_BUFF_LIBRARY_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as LocalBuffLibraryRecord;
    const targetIdentity = buildLocalBuffIdentity(buff);

    for (const [groupKey, group] of Object.entries(parsed)) {
      for (const [itemKey, item] of Object.entries(group.items || {})) {
        for (const [effectKey, effect] of Object.entries(item.effects || {})) {
          const identity = buildLocalBuffIdentity({
            displayName: effect.displayName || effectKey,
            name: effect.name || effectKey,
            type: effect.type,
            value: effect.value,
            description: effect.description,
            condition: effect.condition,
            sourceName: effect.sourceName || item.sourceName || group.sourceName || group.name || groupKey,
            source: effect.source || 'local_custom',
            level: effect.level || '',
            effectKind: effect.effectKind,
            extraHitConfig: effect.extraHitConfig,
          });
          if (identity === targetIdentity) {
            return `${group.id?.trim() || groupKey}.${item.id?.trim() || itemKey}.${effect.id?.trim() || effectKey}`;
          }
        }
      }
    }
  } catch {
    return null;
  }

  return null;
}

function buildBuffTraceId(buff: SkillButtonBuff): string {
  const localTraceId = resolveLocalLibraryTraceId(buff);
  if (localTraceId) {
    return localTraceId;
  }

  const parts: string[] = [];
  if (buff.sourceName?.trim()) {
    parts.push(buff.sourceName.trim());
  } else if (buff.source?.trim()) {
    parts.push(buff.source.trim());
  }
  if (buff.level?.trim()) {
    parts.push(buff.level.trim());
  }
  if (buff.displayName?.trim()) {
    parts.push(buff.displayName.trim());
  } else if (buff.name?.trim()) {
    parts.push(buff.name.trim());
  }
  parts.push(buff.id);
  return parts.join(' / ');
}

function toBuffRows(
  buffs: SkillButtonBuff[],
  contributions: BuffContribution[] = [],
  traceIds?: Map<string, string>
): DamageReportBuffRow[] {
  return buffs.map((buff) => ({
    ...(() => {
      const contribution = contributions.find((item) => item.buffId === buff.id);
      return contribution ? {
        type: contribution.type,
        zone: contribution.zone,
        rawValue: contribution.rawValue,
        runtimeCoefficient: contribution.runtimeCoefficient,
        effectiveValue: contribution.effectiveValue,
        multiplierCoefficient: contribution.multiplierCoefficient,
        multiplier: contribution.multiplier,
      } : buff.multiplier ? {
        type: buff.type,
        effectiveValue: buff.multiplier.coefficient,
        multiplierCoefficient: buff.multiplier.coefficient,
        multiplier: true,
      } : {};
    })(),
    id: buff.id,
    traceId: traceIds?.get(buff.id) ?? buildBuffTraceId(buff),
    name: buff.displayName || buff.name,
    effect: formatBuffEffect(buff),
    sourceName: buff.sourceName,
    ownerCharacterId: buff.ownerCharacterId,
    ownerBuffDomain: buff.ownerBuffDomain,
    ownerBuffGroup: buff.ownerBuffGroup,
  }));
}

function toZoneRows(zones: Array<[BuffContribution['zone'], ZoneCalculationResult | undefined]>): DamageReportZoneRow[] {
  return zones.flatMap(([key, zone]) => zone ? [{
    key,
    additiveTotal: zone.additiveTotal,
    multiplierProduct: zone.multiplierProduct,
    finalValue: zone.finalValue,
  }] : []);
}

function buildRuntimeButton(button: PersistedSkillButton): RuntimeSkillButton {
  const template = getRuntimeOperatorTemplateById(button.characterId || button.characterName);
  return {
    id: button.id,
    characterId: button.characterId || button.characterName,
    characterName: button.characterName,
    skillType: button.skillType as SkillType,
    position: button.position,
    staffIndex: button.staffIndex,
    lineIndex: button.staffIndex,
    nodeIndex: button.nodeIndex,
    nodeNumber: button.nodeNumber,
    isDragging: false,
    isSelected: false,
    isFromSandbox: true,
    skillIconUrl: button.skillIconUrl,
    runtimeSkillId: button.runtimeSkillId,
    skillDisplayName: button.skillDisplayName,
    customHits: button.customHits,
    element: template?.element,
  };
}

function formatElementLabel(element: string | undefined): string {
  switch (element) {
    case 'physical':
      return '物理';
    case 'fire':
      return '火';
    case 'electric':
      return '雷';
    case 'ice':
      return '冰';
    case 'nature':
      return '自然';
    case 'magic':
      return '法术';
    default:
      return element || '-';
  }
}

function formatSkillTypeLabel(skillType: string | undefined): string {
  switch (skillType) {
    case 'A':
      return 'A';
    case 'B':
      return 'B';
    case 'E':
      return 'E';
    case 'Q':
      return 'Q';
    case 'Dot':
      return '持续伤害';
    default:
      return skillType || '-';
  }
}

function formatEquipmentFieldLabel(key: string): string {
  switch (key) {
    case 'strength':
      return '力量';
    case 'agility':
      return '敏捷';
    case 'intelligence':
      return '智力';
    case 'will':
      return '意志';
    case 'mainStatBoost':
      return '主属性提升';
    case 'subStatBoost':
      return '副属性提升';
    case 'allStatBoost':
      return '全属性提升';
    case 'flatAtk':
      return '固定攻击';
    case 'atkPercentBoost':
      return '攻击力百分比提升';
    case 'critRateBoost':
      return '暴击率提升';
    case 'critDmgBonusBoost':
      return '暴击伤害提升';
    case 'physicalDmgBonus':
      return '物理伤害加成';
    case 'fireDmgBonus':
      return '火伤害加成';
    case 'electricDmgBonus':
      return '雷伤害加成';
    case 'iceDmgBonus':
      return '冰伤害加成';
    case 'natureDmgBonus':
      return '自然伤害加成';
    case 'magicDmgBonus':
      return '法术伤害加成';
    case 'skillDmgBonus':
      return '技能伤害加成';
    case 'chainSkillDmgBonus':
      return '连携技伤害加成';
    case 'ultimateDmgBonus':
      return '终结技伤害加成';
    case 'normalAttackDmgBonus':
      return '普攻伤害加成';
    case 'dotDmgBonus':
      return '持续伤害加成';
    case 'imbalanceDmgBonus':
      return '失衡伤害加成';
    case 'sourceSkillBoost':
      return '源石技艺强度';
    case 'allSkillDmgBonus':
      return '全技能伤害加成';
    case 'allDmgBonus':
      return '全伤害加成';
    case 'defense':
      return '防御';
    case 'hp':
      return '生命';
    default:
      return key;
  }
}

function formatEquipmentValue(key: string, value: number): string {
  switch (key) {
    case 'atkPercentBoost':
    case 'critRateBoost':
    case 'critDmgBonusBoost':
    case 'physicalDmgBonus':
    case 'fireDmgBonus':
    case 'electricDmgBonus':
    case 'iceDmgBonus':
    case 'natureDmgBonus':
    case 'magicDmgBonus':
    case 'skillDmgBonus':
    case 'chainSkillDmgBonus':
    case 'ultimateDmgBonus':
    case 'normalAttackDmgBonus':
    case 'dotDmgBonus':
    case 'imbalanceDmgBonus':
    case 'allSkillDmgBonus':
    case 'allDmgBonus':
    case 'weaponAtkPercent':
      return `${(value * 100).toFixed(1)}%`;
    default:
      return `${value}`;
  }
}

function buildEquipmentLines(equipment: Record<string, number | undefined> | undefined): string[] {
  if (!equipment) {
    return [];
  }

  return Object.entries(equipment)
    .filter(([, value]) => typeof value === 'number' && value !== 0)
    .map(([key, value]) => `${formatEquipmentFieldLabel(key)}: ${formatEquipmentValue(key, value as number)}`);
}

function buildSkillRows(
  skills: Record<string, {
    displayName: string;
    buttonType: string;
    hitCount: number;
    hitMeta: Record<string, { multiplier?: number; levels?: Record<string, number>; displayName: string; element: string; skillType: string }>;
  }>,
  skillLevels: Record<string, string> | undefined
): DamageReportCharacterRow['skills'] {
  return Object.entries(skills)
    .sort((left, right) => {
      const order = ['A', 'B', 'E', 'Q', 'Dot'];
      return order.indexOf(left[1].buttonType) - order.indexOf(right[1].buttonType);
    })
    .map(([skillId, skill]) => {
      const levelKey = skillLevels?.[skill.buttonType] || 'M3';
      const hits = Object.entries(skill.hitMeta || {})
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey, 'zh-CN'))
        .map(([hitKey, hit]) => {
          const multiplier = hit.levels?.[levelKey] ?? hit.levels?.M3 ?? hit.multiplier ?? 0;
          return `${hitKey} / ${hit.displayName} / ${(multiplier * 100).toFixed(1)}% / ${formatElementLabel(hit.element)} / ${formatSkillTypeLabel(hit.skillType)}`;
        });

      return {
        id: skillId,
        title: `${skill.buttonType} / ${skill.displayName}`,
        meta: `等级 ${skillLevels?.[skill.buttonType] || '-'}　Hit ${skill.hitCount}`,
        hitLines: hits,
      };
    });
}

function resolveDraftAttributeValue(attributes: Record<string, unknown>, attributeKey: string, levelKey = 'level90'): number {
  const rawValue = attributes[attributeKey];
  if (typeof rawValue === 'number') {
    return rawValue;
  }
  if (rawValue && typeof rawValue === 'object') {
    const levelValues = rawValue as Record<string, unknown>;
    const value = levelValues[levelKey] ?? levelValues.level90;
    return typeof value === 'number' ? value : 0;
  }
  return 0;
}

function formatDamageSourceLabel(sourceKind: DamageReportHitRow['sourceKind']): string {
  switch (sourceKind) {
    case 'normal':
      return '主伤害';
    case 'anomaly':
      return '异常段';
    case 'extraHit':
      return '额外 hit';
    default:
      return sourceKind;
  }
}

function getButtonBuffs(button: PersistedSkillButton): SkillButtonBuff[] {
  return (button.selectedBuff || [])
    .map((buffId) => getBuffById(buffId))
    .filter((buff): buff is SkillButtonBuff => Boolean(buff));
}

function calculateBreakdown(
  panelAtk: number,
  multiplierValue: number,
  critFactor: number,
  damageBonusRate: number,
  defenseZone: number,
  resistanceZone: number,
  amplifyRate: number,
  fragileRate: number,
  vulnerabilityRate: number,
  comboDamageBonus: number,
  imbalanceDamageBonus: number
): number {
  const base = panelAtk * multiplierValue;
  const afterCrit = base * critFactor;
  const afterBonus = afterCrit * damageBonusRate;
  const afterDefense = afterBonus * defenseZone;
  const afterResistance = afterDefense * resistanceZone;
  const afterAmplify = afterResistance * (1 + amplifyRate);
  const afterFragile = afterAmplify * (1 + fragileRate);
  const afterVulnerability = afterFragile * (1 + vulnerabilityRate);
  const afterCombo = afterVulnerability * (1 + comboDamageBonus);
  return afterCombo * (1 + imbalanceDamageBonus);
}

function buildPersistedDisabledBuffMap(button: PersistedSkillButton): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(button.panelConfig?.manualDisabledBuffIdsBySegmentKey ?? {}).map(([segmentKey, buffIds]) => [
      segmentKey,
      Array.isArray(buffIds) ? buffIds : [],
    ])
  );
}

function buildPersistedDisabledHitKeys(button: PersistedSkillButton): string[] {
  return Array.isArray(button.panelConfig?.manualDisabledHitKeys)
    ? button.panelConfig.manualDisabledHitKeys.filter((hitKey): hitKey is string => typeof hitKey === 'string')
    : [];
}

function buildDamageReportPanelBase(button: PersistedSkillButton): {
  baseAtk: number;
  characterAtk: number;
  weaponAtk: number;
  weaponAtkPercent: number;
  abilityBonus: number;
  critRate: number;
  critDmg: number;
  strength?: number;
  agility?: number;
  intelligence?: number;
  will?: number;
  mainStatFinal?: number;
  subStatFinal?: number;
  mainStatField?: 'strength' | 'agility' | 'intelligence' | 'will';
  subStatField?: 'strength' | 'agility' | 'intelligence' | 'will';
  mainStatScale?: number;
  subStatScale?: number;
  allStatScale?: number;
} | null {
  const computedPanel = getCharacterComputed(button.characterId || button.characterName)?.panel;
  if (!computedPanel) {
    return null;
  }

  return {
    baseAtk: computedPanel.baseAtk,
    characterAtk: computedPanel.characterAtk,
    weaponAtk: computedPanel.weaponAtk,
    weaponAtkPercent: computedPanel.weaponAtkPercent,
    abilityBonus: computedPanel.abilityBonus,
    critRate: computedPanel.critRate ?? 0.05,
    critDmg: computedPanel.critDmg ?? 0.5,
    strength: computedPanel.strength,
    agility: computedPanel.agility,
    intelligence: computedPanel.intelligence,
    will: computedPanel.will,
    mainStatFinal: computedPanel.mainStatFinal,
    subStatFinal: computedPanel.subStatFinal,
    mainStatField: computedPanel.mainStatField,
    subStatField: computedPanel.subStatField,
    mainStatScale: computedPanel.mainStatScale,
    subStatScale: computedPanel.subStatScale,
    allStatScale: computedPanel.allStatScale,
  };
}

function buildDamageReportPanel(
  panelBase: ReturnType<typeof buildDamageReportPanelBase>,
  fallbackPanel: { atk: number; critRate: number; critDmg: number },
  appliedBuffs: SkillButtonBuff[],
  stackCounts: Record<string, number> = {}
): { atk: number; critRate: number; critDmg: number } {
  if (!panelBase) {
    return fallbackPanel;
  }

  return calculateBuffedPanel(panelBase, appliedBuffs.filter(isModifierBuff), stackCounts);
}

function readExtraHitStackCount(
  buff: SkillButtonBuff,
  stackCounts: Record<string, number> = {}
): number {
  if (buff.category !== 'countable') {
    return 1;
  }
  const maxStacks = typeof buff.maxStacks === 'number' && Number.isFinite(buff.maxStacks) && buff.maxStacks > 0
    ? Math.floor(buff.maxStacks)
    : 1;
  const rawCount = stackCounts[buff.id];
  const stackCount = typeof rawCount === 'number' && Number.isFinite(rawCount)
    ? Math.floor(rawCount)
    : maxStacks;
  return Math.min(Math.max(stackCount, 0), maxStacks);
}

function resolveAnomalyBaseMultiplierPercent(card: PersistedAnomalyCard): number {
  switch (card.key) {
    case 'magic-burst':
      return 160;
    case 'smash':
      return 150 * (1 + card.level);
    case 'armor-break':
      return 50 * (1 + card.level);
    case 'shatter-ice':
      return 120 * (1 + card.level);
    case 'conductive':
    case 'corrosion':
    case 'burn':
    case 'freeze':
      return 80 * (1 + card.level);
    case 'knockdown':
    case 'launch':
      return 120;
    default:
      return 0;
  }
}

function resolveBurnDotTotalMultiplierPercent(card: PersistedAnomalyCard): number {
  const durationSeconds = typeof card.durationSeconds === 'number' ? card.durationSeconds : 0;
  if (card.key !== 'burn' || resolveBurnDamageMode(card) === 'initialOnly' || durationSeconds <= 0) {
    return 0;
  }
  return 12 * (1 + card.level) * durationSeconds;
}

function resolveBurnDamageMode(card: PersistedAnomalyCard): NonNullable<PersistedAnomalyCard['burnDamageMode']> {
  if (card.key !== 'burn') {
    return 'initialOnly';
  }
  return card.burnDamageMode ?? (card.includeDotInTotal ? 'dotOnly' : 'initialOnly');
}

function resolveAnomalyLevelCoefficient(card: PersistedAnomalyCard): number {
  return resolveSpecialDamageLevelCoefficient(
    card.key === 'shatter-ice' || card.category === 'magic' ? 'artsBurst' : 'physicalAnomaly',
  );
}

function resolveAnomalyElementKey(card: PersistedAnomalyCard, fallbackElement: string | undefined): string {
  switch (card.key) {
    case 'smash':
    case 'knockdown':
    case 'launch':
    case 'shatter-ice':
    case 'armor-break':
      return 'physical';
    case 'conductive':
      return 'electric';
    case 'corrosion':
      return 'nature';
    case 'burn':
      return 'fire';
    case 'freeze':
      return 'ice';
    case 'magic-burst':
      return fallbackElement ?? 'magic';
    default:
      return fallbackElement ?? 'magic';
  }
}

function buildAnomalyReportHits(
  button: PersistedSkillButton,
  minghePanel: MinghePanel | undefined,
  extraHitOwnerPanels: ExtraHitOwnerPanels,
  characterDamageBonus: DamageBonusSnapshot,
  panel: { atk: number; critRate: number; critDmg: number },
  panelBase: ReturnType<typeof buildDamageReportPanelBase>,
  disabledBuffIdsBySegmentKey: Record<string, string[]>,
  normalHitCount: number,
  modifierBuffList: SkillButtonBuff[],
  extraHitBuffList: Array<SkillButtonBuff & { effectKind: 'extraHit'; extraHitConfig: NonNullable<SkillButtonBuff['extraHitConfig']> }>,
  singleHitBuffTargetByBuffId: SingleHitBuffTargetByBuffId,
  stackCounts: Record<string, number> = {}
): DamageReportHitRow[] {
  const anomalyCards = [...(button.anomalyConfig?.selectedDamages ?? []), ...forcedBurnCards(extraHitBuffList)];
  const template = getRuntimeOperatorTemplateById(button.characterId || button.characterName);
  const fallbackElement = template?.element;
  const parsedDamageBonusRecord = characterDamageBonus as unknown as Record<string, number>;
  const baseSourceSkill = getCharacterConfig(button.characterId || button.characterName)?.panelSnapshot?.sourceSkill ?? 0;

  let anomalySequenceOffset = 0;
  const anomalyRows = anomalyCards.flatMap((card) => {
    const baseMultiplierPercent = resolveAnomalyBaseMultiplierPercent(card);
    const levelCoefficient = resolveAnomalyLevelCoefficient(card);
    const elementKey = resolveAnomalyElementKey(card, fallbackElement);
    const isNatureBurst = isNatureBurstAnomaly(card.key, elementKey);
    const disabledBuffIds = new Set(disabledBuffIdsBySegmentKey[card.id] ?? []);
    const appliedBuffs = ((card.selectedBuffIds?.length ?? 0) === 0
      ? modifierBuffList
      : modifierBuffList.filter((buff) => card.selectedBuffIds.includes(buff.id)))
      .filter((buff) => appliesToNatureBurstScope(buff, isNatureBurst) && (!isMingheSmashBonus(buff) || card.key === 'smash'))
      .filter((buff) => (
        isSingleHitMultiplierBonusBuff(buff)
          ? singleHitBuffTargetByBuffId[buff.id] === card.id
          : !disabledBuffIds.has(buff.id)
      ));
    const segmentPanel = buildDamageReportPanel(panelBase, panel, appliedBuffs, stackCounts);
    const buffTotals = calculateBuffTotals(appliedBuffs, stackCounts);
    const sourceSkill = baseSourceSkill + buffTotals.sourceSkillBoost;
    const sourceSkillZone = 1 + sourceSkill / 100;
    const anomalyBaseMultiplier = (baseMultiplierPercent / 100) * levelCoefficient * sourceSkillZone;
    const multiplierAfterBonus = anomalyBaseMultiplier + buffTotals.multiplierBonus;
    const smashBoost = appliedBuffs.filter(isMingheSmashBonus).reduce((factor,buff)=>factor*(buff.multiplier?.coefficient??1),1);
    const finalMultiplier = multiplierAfterBonus * buffTotals.multiplierMultiplier * smashBoost;
    const allDamageBonus = (characterDamageBonus.allDmgBonus || 0) + (buffTotals.allDmgBonus || 0);
    const damageBonusRate = 1
      + calculateElementDmgBonus(elementKey, parsedDamageBonusRecord, buffTotals)
      + calculateSkillDmgBonus('', parsedDamageBonusRecord, buffTotals)
      + allDamageBonus;
    const resistance = calculateResistanceZone(elementKey, button.resistanceConfig?.targetResistance, buffTotals);
    const amplifyRate = calculateAmplifyRate(elementKey, buffTotals);
    const fragileRate = calculateFragileRate(elementKey, buffTotals);
    const vulnerabilityRate = calculateVulnerabilityRate(elementKey, buffTotals);
    const comboDamageBonus = buffTotals.comboDamageBonus;
    const imbalanceDamageBonus = buffTotals.imbalanceDamageBonus + (elementKey === 'physical' ? (characterDamageBonus.imbalanceDmgBonus || 0) : 0);
    const defenseZone = 0.5;
    const expected = calculateBreakdown(segmentPanel.atk, finalMultiplier, 1 + segmentPanel.critRate * segmentPanel.critDmg, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);
    const nonCrit = calculateBreakdown(segmentPanel.atk, finalMultiplier, 1, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);
    const sequenceNumber = normalHitCount + anomalySequenceOffset + 1;
    const burnDamageMode = resolveBurnDamageMode(card);

    const initialRow: DamageReportHitRow = {
      id: `anomaly-${button.id}-${card.id}`,
      title: `${sequenceNumber}段 · ${card.label}`,
      sourceKind: 'anomaly' as const,
      damageSourceLabel: formatDamageSourceLabel('anomaly'),
      skillTypeLabel: '异常',
      elementLabel: formatElementLabel(elementKey),
      damage: expected,
      expected,
      nonCrit,
      crit: nonCrit * (1 + segmentPanel.critDmg),
      hitKey: card.id,
      resistanceZone: resistance.resistanceZone,
      resistance,
      buffs: toBuffRows(appliedBuffs),
    };

    const burnTickMultiplierPercent = 12 * (1 + card.level);
    const burnDotMultiplierPercent = burnDamageMode === 'splitDot'
      ? burnTickMultiplierPercent
      : resolveBurnDotTotalMultiplierPercent(card);
    if (burnDotMultiplierPercent <= 0) {
      anomalySequenceOffset += 1;
      return [initialRow];
    }

    const burnDotBaseMultiplier = (burnDotMultiplierPercent / 100) * levelCoefficient * sourceSkillZone;
    const burnDotFinalMultiplier = (burnDotBaseMultiplier + buffTotals.multiplierBonus) * buffTotals.multiplierMultiplier;
    const burnDotExpected = calculateBreakdown(segmentPanel.atk, burnDotFinalMultiplier, 1 + segmentPanel.critRate * segmentPanel.critDmg, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);
    const burnDotNonCrit = calculateBreakdown(segmentPanel.atk, burnDotFinalMultiplier, 1, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);

    const buildDotRow = (sequence: number, keySuffix: string, titleSuffix = '持续'): DamageReportHitRow => ({
      ...initialRow,
      id: `anomaly-${button.id}-${card.id}-${keySuffix}`,
      title: `${sequence}段 · ${card.label}${titleSuffix}`,
      damage: burnDotExpected,
      expected: burnDotExpected,
      nonCrit: burnDotNonCrit,
      crit: burnDotNonCrit * (1 + segmentPanel.critDmg),
      hitKey: card.id + '-' + keySuffix,
    });

    if (burnDamageMode === 'splitDot') {
      const hitCount = Math.max(1, Math.trunc(card.durationSeconds ?? 0));
      const dotRows = Array.from({ length: hitCount }, (_, dotIndex) => buildDotRow(
        sequenceNumber + dotIndex,
        `dot-${dotIndex + 1}`,
        `持续 ${dotIndex + 1}/${hitCount}`
      ));
      anomalySequenceOffset += hitCount;
      return dotRows;
    }

    if (burnDamageMode === 'dotOnly') {
      anomalySequenceOffset += 1;
      return [buildDotRow(sequenceNumber, 'dot')];
    }
    anomalySequenceOffset += 1;
    return [initialRow];
  });

  let extraHitSequenceOffset = 0;
  const extraHitRows = extraHitBuffList.flatMap((buff) => {
    const config = buff.extraHitConfig;
    if (buff.extraHitConfig.trigger === 'forcedCombustion') return [];
    const elementKey = config.damageType;
    const isNatureBurst = isNatureBurstExtraHit(config);
    const stackCount = readExtraHitStackCount(buff, stackCounts);
    const actor = button.characterId ?? '';
    const owner = extraHitPanelOwner(buff, actor);
    const ownerPanel = owner ? extraHitOwnerPanels[owner] : undefined;
    if (owner && !ownerPanel) return [];
    const actorAttack = config.mingheThunder && actor === MINGHE_ID && panelBase
      ? buildDamageReportPanel(panelBase, panel, modifierBuffList, stackCounts).atk : undefined;
    const panelForThunder = minghePanel && { ...minghePanel, atk: sourceAttackAtButton(minghePanel,actor,modifierBuffList,stackCounts,actorAttack),
      sourceSkill: sourceArtsAtButton(minghePanel.sourceSkill, actor, modifierBuffList, stackCounts) };
    if (stackCount === 0) return [];
    const thunder = mingheThunderBase(config,stackCount,panelForThunder);
    const hitCount = thunder ? 1 : (buff.category === 'countable' ? stackCount : 1);
    const baseSegmentKey = `buff-extra-hit-${buff.id}`;
    const rows = Array.from({ length: hitCount }, (_, hitIndex) => {
      const segmentKey = hitCount > 1 ? `${baseSegmentKey}-${hitIndex + 1}` : baseSegmentKey;
      const disabledBuffIds = new Set([
        ...(disabledBuffIdsBySegmentKey[baseSegmentKey] ?? []),
        ...(disabledBuffIdsBySegmentKey[segmentKey] ?? []),
      ]);
      const appliedBuffs = modifierBuffList.filter((item) => appliesToNatureBurstScope(item, isNatureBurst) && !isMingheSmashBonus(item)
        && (!thunder || appliesToThunder(item, actor)) && (!ownerPanel || affectsIndependentOwnerHit(item))).filter((item) => (
        isSingleHitMultiplierBonusBuff(item)
          ? singleHitBuffTargetByBuffId[item.id] === segmentKey
          : !disabledBuffIds.has(item.id)
      ));
      const segmentPanel = ownerPanel ?? buildDamageReportPanel(panelBase, panel, appliedBuffs, stackCounts);
      const buffTotals = calculateBuffTotals(appliedBuffs, stackCounts);
      const sourceSkill = baseSourceSkill + buffTotals.sourceSkillBoost;
      const baseScaling = resolveExtraHitBaseScaling(config, sourceSkill);
      const sourceBonus = ownerPanel ? ownerPanel.damageBonus ?? EMPTY_DAMAGE_BONUS
        : thunder ? minghePanel?.damageBonus ?? EMPTY_DAMAGE_BONUS : characterDamageBonus;
      const damageBonusRate = 1
        + calculateElementDmgBonus(elementKey, {...sourceBonus}, buffTotals)
        + calculateSkillDmgBonus(config.skillType, {...sourceBonus}, buffTotals)
        + (sourceBonus.allDmgBonus || 0)
        + (buffTotals.allDmgBonus || 0);
      const resistance = calculateResistanceZone(elementKey, button.resistanceConfig?.targetResistance, buffTotals);
      const amplifyRate = calculateAmplifyRate(elementKey, buffTotals);
      const fragileRate = calculateFragileRate(elementKey, buffTotals);
      const vulnerabilityRate = calculateVulnerabilityRate(elementKey, buffTotals);
      const comboDamageBonus = buffTotals.comboDamageBonus;
      const imbalanceDamageBonus = buffTotals.imbalanceDamageBonus + (elementKey === 'physical' ? (sourceBonus.imbalanceDmgBonus || 0) : 0);
      const defenseZone = 0.5;
      const finalMultiplier = thunder?.multiplier ?? (baseScaling.scaledBaseMultiplier + buffTotals.multiplierBonus) * buffTotals.multiplierMultiplier;
      const attack = thunder?.atk ?? segmentPanel.atk;
      const expected = calculateBreakdown(attack, finalMultiplier, thunder ? 1 : 1 + segmentPanel.critRate * segmentPanel.critDmg, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);
      const nonCrit = calculateBreakdown(attack, finalMultiplier, 1, damageBonusRate, defenseZone, resistance.resistanceZone, amplifyRate, fragileRate, vulnerabilityRate, comboDamageBonus, imbalanceDamageBonus);

      return {
        id: hitCount > 1 ? `extra-hit-${button.id}-${buff.id}-${hitIndex + 1}` : `extra-hit-${button.id}-${buff.id}`,
        title: `${normalHitCount + anomalyRows.length + extraHitSequenceOffset + hitIndex + 1}段 · ${buff.displayName}${thunder ? ' · '+thunder.count+'层 · '+thunder.formula : hitCount > 1 ? ' '+(hitIndex + 1)+'/'+hitCount : ''}`,
        sourceKind: 'extraHit' as const,
        damageSourceLabel: formatDamageSourceLabel('extraHit'),
        skillTypeLabel: formatSkillTypeLabel(config.skillType),
        elementLabel: formatElementLabel(elementKey),
        damage: expected,
        expected,
        nonCrit,
        crit: thunder ? nonCrit : nonCrit * (1 + segmentPanel.critDmg),
        hitKey: segmentKey,
        resistanceZone: resistance.resistanceZone,
        resistance,
        buffs: toBuffRows(appliedBuffs),
      };
    });
    extraHitSequenceOffset += hitCount;
    return rows;
  });

  return [...anomalyRows, ...extraHitRows];
}

/** 一次 resolve 得到的按钮级不可变计算输入（反事实循环中不再读取存储）。 */
export interface ResolvedButtonInputs {
  minghePanel?: MinghePanel;
  extraHitOwnerPanels?: ExtraHitOwnerPanels;
  mechanicConfig?: { potential: number; skillLevel?: string; inkRateBonus?: number };
  button: PersistedSkillButton;
  orderIndex: number;
  runtimeButton: ReturnType<typeof buildRuntimeButton>;
  resolvedTemplate: ReturnType<typeof resolveSkillDamageTemplate>;
  damageBonus: DamageBonusSnapshot;
  panel: { atk: number; critRate: number; critDmg: number };
  panelBase: ReturnType<typeof buildDamageReportPanelBase> | null;
  disabledBuffIdsBySegmentKey: Record<string, string[]>;
  disabledHitKeys: string[];
  buffStackCountsByHitKey: Record<string, Record<string, number>>;
  disabledBuffIdsByHitKey: Record<string, string[]>;
  singleHitBuffTargetByBuffId: SingleHitBuffTargetByBuffId;
  allBuffs: SkillButtonBuff[];
  globallyDisabledBuffIds: Set<string>;
  anomalyStatuses: PersistedAnomalyCard[];
  anomalyStateSnapshots: ReturnType<typeof getAnomalyStateSnapshotsByIds>;
  /** buff.id → 展示用 traceId（resolve 阶段预计算，反事实循环不重解析）。 */
  traceIds: Map<string, string>;
  /** RDPS 只读来源 sidecar（应用键 → 解析来源）。 */
  resolvedSourceSidecar: RdpsSourceSidecar;
}

/** Resolve 阶段：读取并固化一个按钮的全部计算输入。 */
function resolveButtonInputs(
  button: PersistedSkillButton,
  orderIndex: number,
  operatorConfigCache: ReturnType<typeof getOperatorConfigPageCache>,
  legacyConditionalActionPresent: boolean,
  resolution?: RdpsResolutionContext
): ResolvedButtonInputs {
  const runtimeButton = buildRuntimeButton(button);
  const disabledIds = new Set(button.panelConfig?.globallyDisabledBuffIds ?? []);
  const rawCards = getButtonBuffs(button);
  const activeCards = rawCards.filter((card) => !disabledIds.has(card.id));
  const manualAction = Boolean(button.combatFacts?.manualOperatorBuffs || activeCards.some((card) => card.manualOperatorCard));
  const resolvedTemplate = resolveSkillDamageTemplate(runtimeButton, button.combatFacts?.mingheSprintHits,
    legacyConditionalActionPresent, manualAction, button.combatFacts?.currentPeriodicDamage);
  const characterConfig = getCharacterConfig(button.characterId || button.characterName);
  const damageBonus = characterConfig?.infoSnap ?? EMPTY_DAMAGE_BONUS;
  const snapshot = characterConfig?.panelSnapshot;
  const sourceConfig = operatorConfigCache?.[runtimeButton.characterId]?.operator;
  const buttonSnapshot = button.runtimeSnapshot;
  const panel = {
    atk: buttonSnapshot?.atk ?? snapshot?.atk ?? 0,
    critRate: buttonSnapshot?.critRate ?? snapshot?.critRate ?? 0.05,
    critDmg: buttonSnapshot?.critDmg ?? snapshot?.critDmg ?? 0.5,
  };
  const panelBase = buildDamageReportPanelBase(button);
  const disabledBuffIdsBySegmentKey = buildPersistedDisabledBuffMap(button);
  const disabledHitKeys = buildPersistedDisabledHitKeys(button);
  const buffStackCountsByHitKey = resolvedTemplate
    ? Object.fromEntries(
        resolvedTemplate.hits.map((hit) => [
          hit.key,
          button.panelConfig?.manualBuffStackCountsBySegmentKey?.[`normal-hit-${hit.key}`] ?? {},
        ])
      )
    : {};
  const disabledBuffIdsByHitKey = resolvedTemplate
    ? Object.fromEntries(
        resolvedTemplate.hits.map((hit) => [
          hit.key,
          disabledBuffIdsBySegmentKey[`normal-hit-${hit.key}`] ?? [],
        ])
      )
    : {};
  const allBuffs = resolveDesktopOperatorActionBuffs(activeCards, runtimeButton.characterId,
    resolvedTemplate?.runtimeSkillId ?? runtimeButton.runtimeSkillId ?? '', legacyConditionalActionPresent, manualAction).concat(rawCards.filter((card) => disabledIds.has(card.id)));
  const globallyDisabledBuffIds = new Set(button.panelConfig?.globallyDisabledBuffIds ?? []);
  const anomalyStatuses = button.anomalyConfig?.selectedStatuses ?? [];
  const anomalyStateSnapshots = getAnomalyStateSnapshotsByIds(button.anomalyConfig?.selectedStateSnapshotIds ?? []);
  const traceIds = new Map(allBuffs.map((buff) => [buff.id, buildBuffTraceId(buff)]));
  return {
    minghePanel: allBuffs.some((buff) => buff.extraHitConfig?.mingheThunder) ? readMingheConfiguredPanel() : undefined,
    extraHitOwnerPanels: readConfiguredExtraHitOwners(allBuffs, runtimeButton.characterId),
    mechanicConfig: isInkSettlement(runtimeButton.characterId, resolvedTemplate?.runtimeSkillId ?? button.runtimeSkillId) ? {
      inkRateBonus: manualAction && getRuntimeOperatorTemplateById(runtimeButton.characterId)?.manualPotentialBuffs ? inkRateBonus(activeCards, runtimeButton.characterId, resolvedTemplate?.runtimeSkillId ?? button.runtimeSkillId) : undefined,
      potential: sourceConfig ? Math.max(0, sourceConfig.potentialCount - 1) : characterConfig?.characterPotential === '满潜' ? 5 : Number.parseInt(characterConfig?.characterPotential ?? '', 10) || 0,
      skillLevel: getCharacterInput(runtimeButton.characterId)?.skillLevels?.B ?? characterConfig?.skillLevelModeMap?.B ?? 'L9',
    } : undefined,
    button,
    orderIndex,
    runtimeButton,
    resolvedTemplate,
    damageBonus,
    panel,
    panelBase,
    disabledBuffIdsBySegmentKey,
    disabledHitKeys,
    buffStackCountsByHitKey,
    disabledBuffIdsByHitKey,
    singleHitBuffTargetByBuffId: button.panelConfig?.singleHitBuffTargetByBuffId ?? {},
    allBuffs: resolveFollowUpBuffs(allBuffs, button.skillType,
      getCharacterInput(runtimeButton.characterId)?.skillLevels?.Q ?? characterConfig?.skillLevelModeMap?.Q ?? 'M3'),
    globallyDisabledBuffIds,
    anomalyStatuses,
    anomalyStateSnapshots,
    traceIds,
    resolvedSourceSidecar: resolution?.sidecar ?? newSidecar(),
  };
}

/** 空 sidecar（未启用 RDPS 解析时的降级）。 */
function newSidecar(): RdpsSourceSidecar {
  const map = new Map<string, import('./rdpsSourceResolution.types').RdpsResolvedSource>();
  return {
    get: (key) => map.get(key),
    set: (key, source) => { map.set(key, source); },
    entries: () => map.entries(),
  };
}

/** Evaluate 阶段：用 resolve 好的输入（+可选来源过滤器）计算按钮报告行。 */
function evaluateButtonReportRow(
  inputs: ResolvedButtonInputs,
  filter?: DamageReportSourceFilter
): DamageReportButtonRow | null {
  const {
    button,
    orderIndex,
    runtimeButton,
    resolvedTemplate,
    damageBonus,
    panel,
    panelBase,
    disabledBuffIdsBySegmentKey,
    disabledHitKeys,
    buffStackCountsByHitKey,
    disabledBuffIdsByHitKey,
    singleHitBuffTargetByBuffId,
    allBuffs,
    globallyDisabledBuffIds,
    anomalyStatuses,
    anomalyStateSnapshots,
    traceIds,
    resolvedSourceSidecar,
  } = inputs;
  if (isInkSettlement(runtimeButton.characterId, resolvedTemplate?.runtimeSkillId ?? button.runtimeSkillId)) {
    return {
      id: button.id,
      characterId: runtimeButton.characterId,
      groupLabel: `第${button.staffIndex + 1}组`,
      orderLabel: `${orderIndex + 1}`.padStart(2, '0'),
      characterName: button.characterName,
      skillName: resolvedTemplate?.displayName ?? button.skillDisplayName ?? '笔意结算',
      skillType: button.skillType,
      damage: 0,
      expected: 0,
      nonCrit: 0,
      share: 0,
      hits: [],
    };
  }
  // 来源过滤消费只读 sidecar（v2）：普通 Buff 与异常派生 Buff 都按解析结果归属。
  const sidecarFilter: DamageReportSourceFilter | undefined = filter
    ? {
        ...filter,
        sourceKeyOf: (buff) => (
          filter.sourceKeyOf?.(buff)
          ?? sourceKeyFromSidecar(resolvedSourceSidecar, buffApplicationKeyOf(button.id, buff))
          ?? defaultSourceKeyOf(buff)
        ),
      }
    : undefined;
  const filteredAllBuffs = applySourceFilter(allBuffs, sidecarFilter);
  const modifierBuffList = filteredAllBuffs.filter((buff) => isModifierBuff(buff) && !globallyDisabledBuffIds.has(buff.id));
  const stateDerivedBuffList = applySourceFilter(
    buildAnomalyStateDerivedBuffs(anomalyStatuses, button.skillType),
    sidecarFilter,
  );
  const stateSnapshotBuffList = applySourceFilter(
    buildAnomalyStateSnapshotBuffs(anomalyStateSnapshots),
    sidecarFilter,
  );
  const combinedModifierBuffList = [...modifierBuffList, ...stateDerivedBuffList, ...stateSnapshotBuffList];
  const extraHitBuffList = filteredAllBuffs
    .filter(isExtraHitBuff)
    .filter((buff) => !globallyDisabledBuffIds.has(buff.id));

  const effectiveDamageBonus = filter?.imbalanceEnabled === false
    ? { ...damageBonus, imbalanceDmgBonus: 0 }
    : damageBonus;
  const resolvedSingleHitBuffTargets = resolvedTemplate
    ? resolveSingleHitMultiplierBonusTargets(
        combinedModifierBuffList,
        resolvedTemplate.hits,
        disabledBuffIdsByHitKey,
        singleHitBuffTargetByBuffId,
      )
    : {};
  const normalHits = resolvedTemplate
    ? calculateSkillButtonDamageV2({
        buttonId: button.id,
        characterId: runtimeButton.characterId,
        runtimeSkillId: resolvedTemplate.runtimeSkillId,
        template: resolvedTemplate,
        buffs: combinedModifierBuffList,
        buffStackCounts: button.buffStackCounts ?? {},
        buffStackCountsByHitKey,
        panel,
        panelBase: panelBase ?? undefined,
        disabledBuffIdsByHitKey,
        singleHitBuffTargetByBuffId: resolvedSingleHitBuffTargets,
        disabledHitKeys,
        targetResistance: button.resistanceConfig?.targetResistance,
        damageBonus: effectiveDamageBonus,
      }).hits.map((hit, index) => ({
        id: `normal-${button.id}-${hit.hit.key}-${index}`,
        title: `${index + 1}段 · ${hit.hit.displayName}`,
        sourceKind: 'normal' as const,
        damageSourceLabel: formatDamageSourceLabel('normal'),
        skillTypeLabel: formatSkillTypeLabel(hit.hit.skillType),
        elementLabel: formatElementLabel(hit.hit.element),
        damage: hit.expected.final,
        expected: hit.expected.final,
        nonCrit: hit.nonCrit.final,
        crit: hit.crit.final,
        hitKey: hit.hit.key,
        resistanceZone: hit.zones.resistanceZone,
        resistance: hit.zones.resistance,
        buffs: toBuffRows(hit.appliedBuffs, hit.buffContributions, traceIds),
        zones: toZoneRows([
          ['skillMultiplier', hit.zones.skillMultiplier],
          ['damageBonus', hit.zones.damageBonus],
          ['amplify', hit.zones.amplify],
          ['fragile', hit.zones.fragile],
          ['vulnerability', hit.zones.vulnerability],
        ]),
      }))
    : [];

  const anomalyHits = buildAnomalyReportHits(
    button,
    inputs.minghePanel,
    inputs.extraHitOwnerPanels ?? {},
    effectiveDamageBonus,
    panel,
    panelBase,
    disabledBuffIdsBySegmentKey,
    normalHits.length,
    combinedModifierBuffList,
    extraHitBuffList,
    resolvedSingleHitBuffTargets,
    button.buffStackCounts ?? {}
  );

  const hits = [...normalHits, ...anomalyHits.map((hit) => disabledHitKeys.includes(hit.hitKey ?? hit.id)
    ? { ...hit, damage: 0, expected: 0, nonCrit: 0, crit: 0 } : hit)];
  if (hits.length === 0 && !resolvedTemplate) {
    return null;
  }

  const expected = hits.reduce((sum, hit) => sum + hit.expected, 0);
  const nonCrit = hits.reduce((sum, hit) => sum + hit.nonCrit, 0);

  return {
    id: button.id,
    characterId: runtimeButton.characterId,
    groupLabel: `第${button.staffIndex + 1}组`,
    orderLabel: `${orderIndex + 1}`.padStart(2, '0'),
    characterName: button.characterName,
    skillName: resolvedTemplate?.displayName ?? button.skillDisplayName ?? button.skillType,
    skillType: button.skillType,
    damage: expected,
    expected,
    nonCrit,
    share: 0,
    hits,
  };
}

function applyTimelineMechanics(inputs: readonly ResolvedButtonInputs[], rows: DamageReportButtonRow[]): MechanicReplay {
  if (!inputs.some((i) => i.mechanicConfig)) return { events: [], settlements: [] };
  const byId = new Map(rows.map((row) => [row.id, row]));
  const actions = inputs.map((input): MechanicAction => {
    const {button, runtimeButton} = input;
    const template = input.resolvedTemplate;
    const row = byId.get(button.id);
    return {
      id: button.id, characterId: runtimeButton.characterId, characterName: button.characterName,
      runtimeSkillId: template?.runtimeSkillId ?? button.runtimeSkillId, skillName: row?.skillName ?? button.skillDisplayName, nodeNumber: button.nodeIndex + 1,
      facts: button.combatFacts, skillLevel: input.mechanicConfig?.skillLevel, potential: input.mechanicConfig?.potential, inkRateBonus:input.mechanicConfig?.inkRateBonus,
      hits: (row?.hits ?? []).map((hit) => ({
        key: hit.hitKey ?? hit.id, name: hit.title, expected: hit.expected, crit: hit.crit ?? hit.nonCrit, nonCrit: hit.nonCrit,
        disabled: input.disabledHitKeys.includes(hit.hitKey ?? hit.id),
      })),
    };
  });
  const replay = replayTimelineMechanics(actions);
  for (const e of replay.events) {
    const row = byId.get(e.buttonId);
    if (!row) continue;
    row.expected += e.expected; row.damage += e.expected; row.nonCrit += e.nonCrit;
    const resistance = { baseResistance: 0, corrosion: 0, resistanceIgnore: 0, effectiveResistance: 0, resistanceZone: 1,
      formulaText: '真实伤害无视抗性' };
    row.hits.push({ id: 'mechanic-' + e.buttonId, title: e.label,
      sourceKind: 'extraHit', damageSourceLabel: '排轴机制', skillTypeLabel: '机制', elementLabel: '寒冷',
      damage: e.expected, expected: e.expected, nonCrit: e.nonCrit, crit: e.crit, resistanceZone: resistance.resistanceZone, resistance, buffs: [] });
  }
  return replay;
}

function buildCharacterReportRow(characterId: string, fallbackName: string): DamageReportCharacterRow {
  const localDraftMap = loadLocalOperatorDraftMap();
  const draft = localDraftMap[characterId];
  const input = getCharacterInput(characterId);
  const config = getCharacterConfig(characterId);

  const attributeLines = draft
    ? [
        `等级 ${draft.level}`,
        `力量 ${resolveDraftAttributeValue(draft.attributes, 'strength')}　敏捷 ${resolveDraftAttributeValue(draft.attributes, 'agility')}　智力 ${resolveDraftAttributeValue(draft.attributes, 'intelligence')}　意志 ${resolveDraftAttributeValue(draft.attributes, 'will')}`,
        `攻击 ${resolveDraftAttributeValue(draft.attributes, 'atk')}　生命 ${resolveDraftAttributeValue(draft.attributes, 'hp')}`,
      ]
    : ['本地角色库未找到该角色草稿'];

  return {
    characterId,
    characterName: draft?.name || fallbackName || config?.characterName || characterId,
    weaponName: input?.weapon?.name || draft?.weapon || '无',
    weaponPotentialMode: input?.weapon?.potentialMode || '-',
    level: draft?.level ?? null,
    skillLevels: input
      ? ['A', 'B', 'E', 'Q', 'Dot'].map((skillType) => `${skillType} ${input.skillLevels?.[skillType as keyof typeof input.skillLevels] || '-'}`)
      : [],
    attributeLines,
    equipmentLines: buildEquipmentLines(input?.equipment),
    skills: draft ? buildSkillRows(draft.skills, input?.skillLevels as Record<string, string> | undefined) : [],
  };
}

/**
 * Resolve 阶段：一次性读取时间轴、按钮持久化数据和全部计算输入，生成
 * 不可变的按钮输入列表与上下文指纹。反事实评估循环不得再次读取存储。
 */
export function resolveDamageReportContext(options: DamageReportSnapshotOptions = {}): {
  inputs: ResolvedButtonInputs[];
  fingerprint: string;
  resolution?: RdpsResolutionContext;
} {
  const timelineData = options.timelineData ?? loadTimelineData();
  if (!timelineData || !Array.isArray(timelineData.staffLines)) {
    return { inputs: [], fingerprint: 'empty' };
  }
  const allowedButtonIds = options.buttonIds ? new Set(options.buttonIds) : null;
  const flattenedButtons = timelineData.staffLines.flatMap((staffLine) =>
    (Array.isArray(staffLine.buttons) ? staffLine.buttons : []).map((timelineButton) => ({
      id: timelineButton.id,
      nodeIndex: timelineButton.nodeIndex,
      timelineButton,
      staffIndex: staffLine.staffIndex,
    }))
  );
  const sorted = [...flattenedButtons].sort(compareTimelineChronology);
  const legacyConditionalActors = new Set(flattenedButtons.flatMap(({ timelineButton }) => {
    const operatorId = timelineButton.characterId ?? '';
    return isLegacyOperatorConditionalSkill(operatorId, timelineButton.runtimeSkillId) ? [operatorId] : [];
  }));

  const persistedButtons: Array<{ persisted: PersistedSkillButton; orderIndex: number }> = [];
  const buttonTable = getSkillButtonTable();
  sorted.forEach(({ timelineButton, staffIndex }, orderIndex) => {
    if (allowedButtonIds && !allowedButtonIds.has(timelineButton.id)) {
      return;
    }
    persistedButtons.push({
      persisted: buttonTable[timelineButton.id] ?? {
        id: timelineButton.id,
        characterId: timelineButton.characterId || timelineButton.characterName,
        characterName: timelineButton.characterName,
        skillType: timelineButton.skillType,
        staffIndex,
        nodeIndex: timelineButton.nodeIndex,
        nodeNumber: timelineButton.nodeNumber,
        position: timelineButton.position,
        runtimeSkillId: timelineButton.runtimeSkillId,
        skillDisplayName: timelineButton.skillDisplayName,
        skillIconUrl: timelineButton.skillIconUrl,
        customHits: timelineButton.customHits,
        selectedBuff: [],
        panelConfig: { selectedBuff: [] },
        runtimeSnapshot: null,
      },
      orderIndex,
    });
  });

  // ── RDPS 来源解析上下文（只读，本次计算内） ─────────────────────────────
  const selectedCharacterIds = getSelectedCharacterIds();
  const operatorConfigCache = getOperatorConfigPageCache() ?? {};
  const candidateBuffList = getCandidateBuffList();
  const allBuffIds = Array.from(new Set(
    persistedButtons.flatMap(({ persisted }) => persisted.selectedBuff ?? []),
  ));
  const allBuffs = allBuffIds
    .map((buffId) => getBuffById(buffId))
    .filter((buff): buff is SkillButtonBuff => Boolean(buff));
  const anomalySnapshotsByButton: Record<string, AnomalyStateSnapshot[]> = {};
  const allAnomalySnapshots: AnomalyStateSnapshot[] = [];
  for (const { persisted } of persistedButtons) {
    const snapshots = getAnomalyStateSnapshotsByIds(persisted.anomalyConfig?.selectedStateSnapshotIds ?? []);
    anomalySnapshotsByButton[persisted.id] = snapshots;
    for (const snapshot of snapshots) {
      if (!allAnomalySnapshots.some((existing) => existing.id === snapshot.id)) {
        allAnomalySnapshots.push(snapshot);
      }
    }
  }
  const anomalyStatusesByButton: Record<string, PersistedAnomalyCard[]> = Object.fromEntries(
    persistedButtons.map(({ persisted }) => [persisted.id, persisted.anomalyConfig?.selectedStatuses ?? []]),
  );
  const resolution = buildRdpsResolutionContext({
    selectedCharacterIds,
    staffLines: timelineData.staffLines,
    buttons: persistedButtons.map(({ persisted }) => persisted),
    operatorConfigCache: operatorConfigCache as never,
    candidateBuffList: candidateBuffList as never,
    anomalyStatusesByButton,
    anomalySnapshotsByButton,
    allAnomalySnapshots,
    allBuffs,
  });

  const inputs = persistedButtons.map(({ persisted, orderIndex }) =>
    resolveButtonInputs(persisted, orderIndex, operatorConfigCache, legacyConditionalActors.has(persisted.characterId ?? ''), resolution),
  );
  const fingerprint = buildContextFingerprint(inputs);
  return { inputs, fingerprint, resolution };
}

/** 内容指纹：至少受按钮、Buff、层数、禁用项、异常与来源解析结果影响。 */
function buildContextFingerprint(inputs: readonly ResolvedButtonInputs[]): string {
  const parts = inputs.map((input) => {
    const buffFingerprints = input.allBuffs.map((buff) => {
      const key = buffApplicationKeyOf(input.button.id, buff);
      const source = sourceKeyFromSidecar(input.resolvedSourceSidecar, key);
      return JSON.stringify([buff.id, buff.name, buff.type, buff.value, buff.category, source, buff.alternativeGroup,
        buff.alternativePriority, buff.manualEffects, buff.extraHitConfig]);
    }).join(',');
    const anomalyFingerprints = input.anomalyStatuses.map((card) => `${card.id}:${card.key}:${String(card.sourceCharacterId ?? '')}`).join(',');
    const snapshotFingerprints = input.anomalyStateSnapshots.map((snapshot) => `${snapshot.id}:${snapshot.key}:${snapshot.sourceCharacterId}:${snapshot.special === true}:${snapshot.effectValue}`).join(',');
    return `${input.button.id}[${buffFingerprints}][${anomalyFingerprints}][${snapshotFingerprints}][${JSON.stringify(input.button.buffStackCounts ?? {})}][${JSON.stringify(input.button.panelConfig ?? {})}][${JSON.stringify(input.button.combatFacts ?? {})}][${JSON.stringify(input.mechanicConfig ?? {})}][${JSON.stringify(input.minghePanel)}][${JSON.stringify(input.extraHitOwnerPanels)}]`;
  });
  return parts.join('|');
}

/**
 * Evaluate 阶段：对 resolve 好的按钮输入执行可过滤评估，输出总期望伤害、
 * 总非暴击伤害与 Hit 评估计数。不启用过滤器时结果与现有报表路径一致。
 */
export function evaluateDamageReportContext(
  inputs: readonly ResolvedButtonInputs[],
  filter?: DamageReportSourceFilter,
): { totalExpected: number; totalNonCrit: number; hitEvaluationCount: number; expectedByCharacter: Map<string, number> } {
  const rows = inputs.map((input) => evaluateButtonReportRow(input, filter)).filter((row): row is DamageReportButtonRow => row !== null);
  applyTimelineMechanics(inputs, rows);
  const expectedByCharacter = new Map<string, number>();
  let totalExpected = 0;
  let totalNonCrit = 0;
  let hitEvaluationCount = 0;
  for (const row of rows) {
    totalExpected += row.expected;
    totalNonCrit += row.nonCrit;
    hitEvaluationCount += row.hits.length;
    expectedByCharacter.set(row.characterId, (expectedByCharacter.get(row.characterId) ?? 0) + row.expected);
  }
  return { totalExpected, totalNonCrit, hitEvaluationCount, expectedByCharacter };
}

export function readTimelineMechanicDetail(buttonId: string, timelineData?: DamageReportSnapshotOptions['timelineData']) {
  const { inputs } = resolveDamageReportContext({timelineData});
  const rows = inputs.map((input) => evaluateButtonReportRow(input)).filter((row): row is DamageReportButtonRow => Boolean(row));
  const replay = applyTimelineMechanics(inputs, rows);
  const row = rows.find((item) => item.id === buttonId);
  return {
    hits: row?.hits.filter((hit) => hit.damageSourceLabel === '排轴机制') ?? [],
    settlement: replay.settlements.find((settlement) => settlement.actionId === buttonId),
  };
}

export function buildDamageReportSnapshot(options: DamageReportSnapshotOptions = {}): DamageReportSnapshot {
  const timelineData = loadTimelineData();
  if (!timelineData || !Array.isArray(timelineData.staffLines)) {
    return {
      generatedAt: Date.now(),
      totalDamage: 0,
      totalExpected: 0,
      totalNonCrit: 0,
      buttonCount: 0,
      buttons: [],
      characters: [],
    };
  }

  const allowedButtonIds = options.buttonIds ? new Set(options.buttonIds) : null;
  const context = resolveDamageReportContext({ buttonIds: options.buttonIds });
  const inputs = context.inputs;
  const buttons: DamageReportButtonRow[] = [];
  for (const input of inputs) {
    if (allowedButtonIds && !allowedButtonIds.has(input.button.id)) {
      continue;
    }
    const reportRow = evaluateButtonReportRow(input);
    if (reportRow) {
      buttons.push(reportRow);
    }
  }

  const mechanics = applyTimelineMechanics(inputs, buttons);
  const totalExpected = buttons.reduce((sum, button) => sum + button.expected, 0);
  const totalNonCrit = buttons.reduce((sum, button) => sum + button.nonCrit, 0);
  const characterSeen = new Set<string>();
  const characters: DamageReportCharacterRow[] = [];

  buttons.forEach((button) => {
    if (characterSeen.has(button.characterId)) {
      return;
    }
    characterSeen.add(button.characterId);
    characters.push(buildCharacterReportRow(button.characterId, button.characterName));
  });

  const rdps = options.includeRdps === true
    ? computeRdpsAttribution(inputs, {
        contextFingerprint: context.fingerprint,
        resolutionDiagnostics: context.resolution?.diagnostics,
        characterNameById: context.resolution?.directory.nameByCharacterId,
        teamCharacterIds: context.resolution
          ? Array.from(context.resolution.directory.teamOrder.entries())
              .sort((left, right) => left[1] - right[1])
              .map(([characterId]) => characterId)
          : undefined,
      })
    : undefined;

  return {
    generatedAt: Date.now(),
    totalDamage: totalExpected,
    totalExpected,
    totalNonCrit,
    buttonCount: buttons.length,
    buttons: buttons.map((button) => ({
      ...button,
      share: totalExpected > 0 ? button.expected / totalExpected : 0,
    })),
    characters,
    byElement: summarizeDamageReportElements(buttons.flatMap((button) => button.hits.map((hit) => ({
      element: hit.elementLabel, expected: hit.expected, crit: hit.crit ?? hit.nonCrit, nonCrit: hit.nonCrit,
    })))),
    mechanics: { events: mechanics.events },
    ...(rdps ? { rdps } : {}),
  };
}
