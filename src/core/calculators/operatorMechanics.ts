export const OPERATOR_MECHANIC_SKILL_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'] as const;

// AKEData 1.7.2@12190603-5. The ordered arrays follow SkillPatchTable's level field.
const inkRate = [0.08, 0.08, 0.08, 0.09, 0.09, 0.09, 0.10, 0.10, 0.10, 0.11, 0.12, 0.13];

function nonNegative(input: number): number {
  return Number.isFinite(input) ? Math.max(0, input) : 0;
}

function boundedCount(input: number, maximum: number): number {
  return Math.min(maximum, Math.floor(nonNegative(input)));
}

function skillIndex(level: string): number {
  const index = OPERATOR_MECHANIC_SKILL_LEVELS.findIndex((candidate) => candidate === level);
  return index < 0 ? 8 : index;
}

export function calculateSuiInkDamage(recordedTargetDamage: number, level: string, potentialOne = false) {
  const rate = inkRate[skillIndex(level)] + (potentialOne ? 0.07 : 0);
  return { duration: 20, rate, fixedDamage: nonNegative(recordedTargetDamage) * rate };
}

export function calculateMingheThundertrigger(input: {
  attack: number;
  sourceSkill: number;
  layers: number;
  upgradedTalent: boolean;
  potentialOne: boolean;
  potentialFive: boolean;
}) {
  const layers = boundedCount(input.layers, 12);
  const perLayer = input.upgradedTalent ? 3.3 : 2.2;
  const perSourceSkill = (input.upgradedTalent ? 0.006 : 0.004) * (input.potentialFive ? 1.2 : 1);
  const multiplier = layers * perLayer * (1 + nonNegative(input.sourceSkill) * perSourceSkill);
  const targetBaseDamage = nonNegative(input.attack) * multiplier;
  return {
    layers,
    targetBaseDamage,
    nearbyBaseDamage: targetBaseDamage * (input.potentialOne ? 0.5 : 0.4),
    crushMultiplier: layers === 0 ? 1 : input.potentialOne ? 1.4 : 1.2,
  };
}
