import type { StoredOperatorBuffMetadata } from './operatorModifier';
/**
 * Buff 领域类型定义
 * 区分候选 Buff 和已选 Buff 实体
 */

/**
 * 候选 Buff 类型
 * 用于 def.candidate-buff-list.v1，只包含展示和选择所需字段
 * 不要求稳定 id，不等同于 SkillButtonBuff
 */
export type BuffEffectKind = 'modifier' | 'extraHit';
export type BuffCategory = 'condition' | 'countable' | 'passive';

export interface BuffMultiplier {
  coefficient: number;
}

export interface BuffCalculationMeta {
  multiplier?: BuffMultiplier;
}
export type BuffExtraHitTrigger = 'physicalAbnormal' | 'normalAttack' | 'forcedCombustion' | 'skillCast';
export type FollowUpAttack = 'rain' | 'finalRain' | 'frozenFinisher';
export type BuffExtraHitDamageType = 'physical' | 'magic' | 'fire' | 'electric' | 'ice' | 'nature';
export type BuffExtraHitSkillType = '' | 'A' | 'B' | 'E' | 'Q' | 'Dot';
export type BuffExtraHitFormulaMode = 'inherited' | 'sourceSkill';
export type BuffExtraHitLevelCurve = 'physicalAnomaly' | 'artsBurst';

export interface BuffExtraHitConfig {
  key: string;
  damageType: BuffExtraHitDamageType;
  skillType: BuffExtraHitSkillType;
  baseMultiplier: number;
  useOwnerPanel?: true;
  /** User-selected 殷雷 card. A stack is one thunder layer, not a separate impact. */
  mingheThunder?: { artsPerPoint: number; nearbyFactor?: number };
  imbalanceValue: number;
  cooldownSeconds: number;
  trigger: BuffExtraHitTrigger;
  durationSeconds?: number;
  attackOrder?: FollowUpAttack;
  sourceSkillLevelType?: 'Q';
  levels?: Record<string, number>;
  /** 缺省为 inherited，保证旧数据继续使用原有额外伤害公式。 */
  formulaMode?: BuffExtraHitFormulaMode;
  /** 仅 sourceSkill 模式使用；缺省为物理异常等级曲线。 */
  levelCurve?: BuffExtraHitLevelCurve;
}

export interface CandidateBuff extends StoredOperatorBuffMetadata {
  schemaVersion?: 2;
  displayName: string;  // Buff 显示名称，用于在 UI 中显示
  name: string;         // Buff 名称
  level: string;        // Buff 等级，用于在 UI 中显示
  value?: number;       // Buff 数值（可选）
  type?: string;        // Buff 类型（可选）
  source: string;       // Buff 来源（角色名或武器名）
  sourceName: string;   // Buff 来源名称，用于在 UI 中显示
  description: string;  // Buff 描述，用于在 UI 中显示
  condition?: string;   // Buff 触发条件（可选）
  category?: BuffCategory;
  maxStacks?: number;
  multiplier?: BuffMultiplier;
  effectKind?: BuffEffectKind;
  extraHitConfig?: BuffExtraHitConfig;
  origin?: 'local' | 'json' | 'operatorConfigSnapshot' | 'operatorStudio';
  ownerBuffDomain?: 'operator' | 'weapon' | 'equipment';
  ownerCharacterId?: string;
  ownerBuffGroup?: 'talent' | 'potential' | 'skill' | 'weaponSkill' | 'threePiece';
  valueMode?: 'fixed' | 'derived';
  derivedValue?: {
    source: 'hp' | 'atk' | 'strength' | 'agility' | 'intelligence' | 'will' | 'sourceSkill';
    perPointValue: number;
  };
}

/**
 * Buff JSON 文件结构接口
 */
export interface BuffData {
  buffs?: CandidateBuff[];
}
