export function calculateStateEffectEnhancement(sourceSkill: number): number {
  return sourceSkill > 0 ? 2 * sourceSkill / (sourceSkill + 300) : 0;
}
