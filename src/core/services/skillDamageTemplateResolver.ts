import { hasCatalog, latestCatalogVersion, timelineCatalogVersion } from '../../platform/data/officialCatalog';
import type { HitSkillType, SkillButton as SkillButtonType } from '../../types';
import type { ResolvedHitTemplate, ResolvedSkillDamageTemplate } from '../calculators/skillDamage.types';
import type { RuntimeOperatorTemplate, RuntimeOperatorTemplateSkill } from '../templates/operatorTemplate';
import { getCharacterInput, getRuntimeOperatorTemplateById, getRuntimeOperatorTemplateMap } from '../../utils/storage';
import type { SkillButtonBuff } from '../../types/storage';
import { resolveOperatorActionBuffs, resolveOperatorActionHits, resolveOperatorPotentialBuffs } from '../calculators/operatorConditionalMultiplier';

type LeveledHit = {
  multiplier: number;
  levels?: Record<string, number>;
};

function resolveHitMultiplier(hit: LeveledHit, levelKey: string): number {
  return hit.levels?.[levelKey] ?? hit.multiplier;
}

function normalizeHits(
  button: SkillButtonType,
  runtimeSkillId: string,
  displayName: string,
  hits: Array<{
    key: string;
    displayName: string;
    multiplier: number;
    levels?: Record<string, number>;
    element: SkillButtonType['element'];
    skillType: HitSkillType;
    levelSourceType?: HitSkillType;
  }>,
  description?: string,
): ResolvedSkillDamageTemplate {
  const levels = getCharacterInput(button.characterId)?.skillLevels;
  return {
    characterId: button.characterId,
    characterName: button.characterName,
    runtimeSkillId,
    displayName,
    description,
    buttonType: button.skillType,
    hits: hits.map((hit): ResolvedHitTemplate => ({
      key: hit.key,
      displayName: hit.displayName,
      multiplier: resolveHitMultiplier(hit, levels?.[hit.levelSourceType ?? hit.skillType] ?? levels?.[button.skillType] ?? 'M3'),
      element: (hit.element ?? button.element ?? 'physical') as ResolvedHitTemplate['element'],
      skillType: hit.skillType,
    })),
  };
}

function isTypedRuntimeSkillId(runtimeSkillId: string | undefined): boolean {
  return /^skill-(A|B|E|Q|Dot)-\d+$/.test(runtimeSkillId ?? '') || /^official-(A|B|E|Q|Dot)$/.test(runtimeSkillId ?? '');
}

function resolveLegacyRuntimeSkill(
  button: SkillButtonType,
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
  button: SkillButtonType, template = getRuntimeOperatorTemplateById(button.characterId)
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
  button: SkillButtonType,
  mingheSprintHits?: number,
  legacyConditionalActionPresent = false,
  manualAction = false,
): ResolvedSkillDamageTemplate | null {
  const runtimeSkillId = button.runtimeSkillId ?? `${button.characterId}-${button.skillType}`;
  const displayName = button.skillDisplayName ?? button.skillType;

  const template = getRuntimeOperatorTemplateById(button.characterId);
  const runtimeSkill = resolveRuntimeTemplateSkill(button, template);
  if (runtimeSkill) {
    const version = timelineCatalogVersion();
    const useSavedHits = latestCatalogVersion() && (!version || !hasCatalog(version))
      && button.customHits?.length && button.customHits.every(hit => hit.levels && Object.keys(hit.levels).length);
    const hits = useSavedHits ? button.customHits! : runtimeSkill.hits;
    const resolved = normalizeHits(
      button,
      runtimeSkill.id,
      runtimeSkill.displayName || displayName,
      hits.map((hit) => ({
        key: hit.key,
        displayName: hit.displayName,
        multiplier: hit.multiplier,
        levels: hit.levels,
        levelSourceType: hit.levelSourceType,
        element: hit.element,
        skillType: hit.skillType,
      })),
      runtimeSkill.description,
    );
    return {
      ...resolved,
      hits: resolveOperatorActionHits(resolved.hits, configuredSkill(button.characterId, runtimeSkill.id, legacyConditionalActionPresent, template, manualAction), mingheSprintHits),
    };
  }

  if (button.customHits && button.customHits.length > 0) {
    return normalizeHits(button, runtimeSkillId, displayName, button.customHits);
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

function configuredSkill(operatorId: string, runtimeSkillId: string, legacyLayerActionPresent: boolean,
  template: RuntimeOperatorTemplate | null, manualAction: boolean) {
  const input = getCharacterInput(operatorId);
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
  manualAction ||= buffs.some((card) => card.manualOperatorCard);
  const configured = resolveOperatorPotentialBuffs(buffs, (id) => {
    const input = getCharacterInput(id);
    const owner = templates[id];
    return { potential: input?.potential, skillLevels: input?.skillLevels, potentialModifiers: owner?.potentialModifiers, buffs: owner?.buffs, manualPotentialBuffs:owner?.manualPotentialBuffs, manualAction };
  });
  return resolveOperatorActionBuffs(configured, configuredSkill(operatorId, runtimeSkillId, legacyLayerActionPresent, templates[operatorId] ?? null, manualAction));
}
