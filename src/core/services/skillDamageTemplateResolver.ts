import { hasCatalog, timelineCatalogVersion } from '../../platform/data/officialCatalog';
import type { HitSkillType, SkillButton as SkillButtonType } from '../../types';
import type { ResolvedHitTemplate, ResolvedSkillDamageTemplate } from '../calculators/skillDamage.types';
import type { RuntimeOperatorTemplate, RuntimeOperatorTemplateSkill } from '../templates/operatorTemplate';
import { getCharacterInput, getOperatorConfigPageCache, getRuntimeOperatorTemplateById, getRuntimeOperatorTemplateMap } from '../../utils/storage';
import type { CharacterInputConfig, SkillButtonBuff } from '../../types/storage';
import { resolveOperatorActionBuffs, resolveOperatorActionHits, resolveOperatorPotentialBuffs } from '../calculators/operatorConditionalMultiplier';

type DamageButton = Pick<SkillButtonType, 'id' | 'characterId' | 'characterName' | 'skillType'
  | 'runtimeSkillId' | 'skillDisplayName' | 'customHits' | 'element'> & Partial<SkillButtonType>;

type LeveledHit = {
  multiplier: number;
  levels?: Record<string, number>;
};

function resolveHitMultiplier(hit: LeveledHit, levelKey: string): number {
  return hit.levels?.[levelKey] ?? hit.multiplier;
}

function normalizeHits(
  button: DamageButton,
  runtimeSkillId: string,
  displayName: string,
  hits: Array<{
    key: string;
    displayName: string;
    multiplier: number;
    levels?: Record<string, number>;
    perHitLevels?: Record<string, number>;
    element: SkillButtonType['element'];
    skillType: HitSkillType;
    levelSourceType?: HitSkillType;
  }>,
  levels: CharacterInputConfig['skillLevels'] | undefined,
  description?: string,
  usePeriodicTick = false,
): ResolvedSkillDamageTemplate {
  return {
    characterId: button.characterId,
    characterName: button.characterName,
    runtimeSkillId,
    displayName,
    description,
    buttonType: button.skillType,
    hits: hits.map((hit): ResolvedHitTemplate => {
      const level = levels?.[hit.levelSourceType ?? hit.skillType] ?? levels?.[button.skillType] ?? 'M3';
      return {
        key: hit.key,
        displayName: hit.displayName,
        multiplier: (usePeriodicTick ? hit.perHitLevels?.[level] : undefined) ?? resolveHitMultiplier(hit, level),
        perHitMultiplier: hit.perHitLevels?.[level],
        element: (hit.element ?? button.element ?? 'physical') as ResolvedHitTemplate['element'],
        skillType: hit.skillType,
      };
    }),
  };
}

function isTypedRuntimeSkillId(runtimeSkillId: string | undefined): boolean {
  return /^skill-(A|B|E|Q|Dot)-\d+$/.test(runtimeSkillId ?? '') || /^official-(A|B|E|Q|Dot)$/.test(runtimeSkillId ?? '');
}

function resolveLegacyRuntimeSkill(
  button: DamageButton,
  skills: RuntimeOperatorTemplateSkill[]
): RuntimeOperatorTemplateSkill | null {
  const runtimeSkillId = button.runtimeSkillId;
  if (!runtimeSkillId || isTypedRuntimeSkillId(runtimeSkillId)) {
    return null;
  }

  const legacyIndexMatch = runtimeSkillId.match(/^skill-(\d+)$/);
  if (legacyIndexMatch) {
    const legacyIndex = Number(legacyIndexMatch[1]);
    const sameTypeSkills = skills.filter((skill) => skill.buttonType === button.skillType);
    const candidate = Number.isInteger(legacyIndex) && legacyIndex > 0 ? sameTypeSkills[legacyIndex - 1] : undefined;
    if (candidate) {
      return candidate;
    }
  }

  const sameTypeSkills = skills.filter((skill) => skill.buttonType === button.skillType);
  if (sameTypeSkills.length === 1) {
    return sameTypeSkills[0];
  }

  return null;
}

export function resolveRuntimeTemplateSkill(
  button: DamageButton, template = getRuntimeOperatorTemplateById(button.characterId)
): RuntimeOperatorTemplateSkill | null {
  if (!template) {
    return null;
  }

  let runtimeSkill = template.skills.find((skill) => skill.id === button.runtimeSkillId);

  if (!runtimeSkill) {
    const legacyRuntimeSkill = resolveLegacyRuntimeSkill(button, template.skills);
    if (legacyRuntimeSkill) {
      runtimeSkill = legacyRuntimeSkill;
    } else if (button.runtimeSkillId) {
      console.warn(
        `[resolveSkillDamageTemplate] runtimeSkillId 未命中，fallback 到 buttonType:\n` +
        `  button.id=${button.id}\n` +
        `  characterId=${button.characterId}\n` +
        `  runtimeSkillId=${button.runtimeSkillId}\n` +
        `  skillType=${button.skillType}\n` +
        `  template.skills=[${template.skills.map(skill => skill.id).join(', ')}]`
      );
    }
    if (!runtimeSkill) {
      runtimeSkill = template.skills.find((skill) => skill.buttonType === button.skillType);
    }
  }

  return runtimeSkill ?? null;
}

export function resolveSkillDamageTemplate(
  button: DamageButton,
  mingheSprintHits?: number,
  legacyConditionalActionPresent = false,
  manualAction = false,
  usePeriodicTick = false,
): ResolvedSkillDamageTemplate | null {
  const version = timelineCatalogVersion();
  return resolveCatalogSkillDamage(button, getRuntimeOperatorTemplateById(button.characterId),
    getCharacterInput(button.characterId), Boolean(version && !hasCatalog(version)),
    legacyConditionalActionPresent, manualAction, mingheSprintHits, usePeriodicTick);
}

// Calculation and compatibility checks must resolve the same aliases, levels and potential rules.
export function resolveCatalogSkillDamage(button: DamageButton, template: RuntimeOperatorTemplate | null,
  input: CharacterInputConfig | null | undefined, missingCatalog: boolean,
  legacyConditionalActionPresent: boolean, manualAction: boolean, mingheSprintHits?: number, usePeriodicTick = false,
): ResolvedSkillDamageTemplate | null {
  const runtimeSkillId = button.runtimeSkillId ?? `${button.characterId}-${button.skillType}`;
  const displayName = button.skillDisplayName ?? button.skillType;
  const runtimeSkill = resolveRuntimeTemplateSkill(button, template);
  if (runtimeSkill) {
    const saved = button.customHits;
    const hits = missingCatalog && saved?.length && saved.every(hit => hit.levels && Object.keys(hit.levels).length)
      ? saved : runtimeSkill.hits;
    const resolved = normalizeHits(button, runtimeSkill.id, runtimeSkill.displayName || displayName,
      hits, input?.skillLevels, runtimeSkill.description, usePeriodicTick);
    return {
      ...resolved,
      hits: resolveOperatorActionHits(resolved.hits, configuredSkill(button.characterId, runtimeSkill.id,
        legacyConditionalActionPresent, template, manualAction, input), mingheSprintHits),
    };
  }

  if (button.customHits && button.customHits.length > 0) {
    return normalizeHits(button, runtimeSkillId, displayName, button.customHits, input?.skillLevels, undefined, usePeriodicTick);
  }

  console.warn(
    `[resolveSkillDamageTemplate] 未能解析技能模板:\n` +
    `  button.id=${button.id}\n` +
    `  characterId=${button.characterId}\n` +
    `  runtimeSkillId=${button.runtimeSkillId ?? 'N/A'}\n` +
    `  skillType=${button.skillType}`
  );
  return null;
}

export function configuredSkill(operatorId: string, runtimeSkillId: string, legacyLayerActionPresent: boolean,
  template: RuntimeOperatorTemplate | null, manualAction: boolean, input: CharacterInputConfig | null | undefined) {
  return {
    operatorId, runtimeSkillId, potential: input?.potential, potentialModifiers: template?.potentialModifiers, legacyLayerActionPresent,
    skillLevels: input?.skillLevels, buffs: template?.buffs, manualPotentialBuffs: template?.manualPotentialBuffs, manualAction,
    multiplierOf: (skillId: string) => {
      const source = template?.skills.find((skill) => skill.id === skillId)?.hits[0];
      return source && resolveHitMultiplier(source, input?.skillLevels[source.skillType] ?? 'M3');
    },
  };
}

export function resolveDesktopOperatorActionBuffs(
  buffs: SkillButtonBuff[], operatorId: string, runtimeSkillId: string, legacyLayerActionPresent: boolean, manualAction = false,
): SkillButtonBuff[] {
  if (!buffs.length) return buffs;
  const templates = getRuntimeOperatorTemplateMap();
  const configCache = getOperatorConfigPageCache();
  manualAction ||= buffs.some((card) => card.manualOperatorCard);
  const configured = resolveOperatorPotentialBuffs(buffs, (id) => {
    const input = getCharacterInput(id);
    const owner = templates[id];
    return {
      potential: input?.potential,
      skillLevels: { ...input?.skillLevels, ...configCache[id]?.operator.skillConfig },
      potentialModifiers: owner?.potentialModifiers,
      buffs: owner?.buffs,
      manualPotentialBuffs: owner?.manualPotentialBuffs,
      manualAction,
    };
  });
  return resolveOperatorActionBuffs(configured, configuredSkill(operatorId, runtimeSkillId, legacyLayerActionPresent, templates[operatorId] ?? null, manualAction, getCharacterInput(operatorId)));
}
