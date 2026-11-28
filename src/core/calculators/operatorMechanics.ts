export const OPERATOR_MECHANIC_SKILL_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'] as const;

// AKEData 1.7.2@12190603-5. The ordered arrays follow SkillPatchTable's level field.
const inkRate = [0.08, 0.08, 0.08, 0.09, 0.09, 0.09, 0.10, 0.10, 0.10, 0.11, 0.12, 0.13];
const sweetpieBase = [1.33, 1.47, 1.6, 1.73, 1.87, 2, 2.13, 2.27, 2.4, 2.57, 2.77, 3];
const sweetpiePerLayer = [0.44, 0.49, 0.53, 0.58, 0.62, 0.67, 0.71, 0.76, 0.8, 0.86, 0.92, 1];
const purrcheBomb = [1.33, 1.47, 1.6, 1.73, 1.87, 2, 2.13, 2.27, 2.4, 2.57, 2.77, 3];
const purrcheCraft = [0.66, 0.72, 0.79, 0.85, 0.95, 1.01, 1.08, 1.14, 1.2, 1.27, 1.38, 1.5];
const purrcheSpecial = [2.67, 2.93, 3.2, 3.47, 3.73, 4, 4.27, 4.53, 4.8, 5.13, 5.53, 6];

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

export function calculateSweetpieSkill(level: string, priorLayers: number, returnedWeapons: number, potentialThree = false) {
  const index = skillIndex(level);
  const consumedLayers = Math.floor(nonNegative(priorLayers)) + boundedCount(returnedWeapons, 3);
  const effectiveLayers = boundedCount(consumedLayers, 3);
  return {
    consumedLayers,
    effectiveLayers,
    multiplier: sweetpieBase[index] + effectiveLayers * sweetpiePerLayer[index] * (potentialThree ? 1.2 : 1),
    burns: effectiveLayers === 3,
  };
}

export function calculatePurrcheGifts(level: string, bombCount: number, specialGift: boolean, potentialFive = false) {
  const index = skillIndex(level);
  const bombs = boundedCount(bombCount, 3);
  const crafts = 3 - bombs;
  return {
    bombs,
    crafts,
    multiplier: bombs * purrcheBomb[index] + crafts * purrcheCraft[index] + (specialGift ? purrcheSpecial[index] * (potentialFive ? 1.2 : 1) : 0),
  };
}
