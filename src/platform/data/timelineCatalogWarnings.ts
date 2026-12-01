import type { TimelineSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import type { SkillType } from '../../types';
import type { OperatorDraft } from '../../core/templates/operatorTemplate';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import { configuredSkill, resolveCatalogSkillDamage, resolveRuntimeTemplateSkill } from '../../core/services/skillDamageTemplateResolver';
import { isLegacyOperatorConditionalSkill, resolveOperatorActionBuffs } from '../../core/calculators/operatorConditionalMultiplier';
import { manualHit } from '../../core/calculators/manualOperatorBuffs';
import { isLegacyArrowfieldFragility } from '../../core/services/natureBurstBuff';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { AVAILABLE_CATALOG, type CatalogSelection, hasCatalog, latestCatalogVersion, readCatalogItem } from './officialCatalog';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const cosmetic = new Set(['avatarUrl', 'imgUrl', 'iconUrl', 'updatedAt', 'description', 'displayName']);
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !cosmetic.has(key))
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => [key, comparable(child)]));
}
function differs(a: unknown, b: unknown) {
  return JSON.stringify(comparable(a)) !== JSON.stringify(comparable(b));
}
const parsedLibraries = new Map<string, { raw: string | null; parsed: Row }>();
function library(key: string, version: CatalogSelection, side: 'old' | 'next'): Row {
  const raw = readCatalogItem(key, version);
  const cacheKey = side + key;
  const cached = parsedLibraries.get(cacheKey);
  if (cached && cached.raw === raw) return cached.parsed;
  let parsed: Row;
  try { parsed = row(JSON.parse(raw || '{}')); } catch { parsed = {}; }
  parsedLibraries.set(cacheKey, { raw, parsed });
  return parsed;
}
function byIdOrName(rows: Row, id: string) {
  return rows[id] ?? Object.values(rows).find(value => row(value).name === id);
}
function equipmentIndex(library: Row) {
  const index = new Map<string, { item: Row; set: Row }>();
  for (const set of Object.values(row(library.gearSets)).map(row)) {
    for (const [id, item] of Object.entries(row(set.equipments))) index.set(id, { item: row(item), set });
  }
  return index;
}
function effectIndex(groups: Row) {
  const result = new Map<string, Row>();
  for (const [groupId, groupValue] of Object.entries(groups)) {
    const group = row(groupValue);
    for (const [itemId, itemValue] of Object.entries(row(group.items))) {
      const item = row(itemValue);
      for (const [key, effect] of Object.entries(row(item.effects))) {
        const e = row(effect);
        result.set(JSON.stringify([groupId, itemId, key]), e);
        result.set(JSON.stringify([e.sourceName || item.sourceName || group.sourceName || group.name, e.name || key]), e);
      }
    }
  }
  return result;
}

type TimelineCatalogInputs = Pick<TimelineSnapshotPayload, 'officialDataVersion' | 'selectedCharacters'
  | 'skillButtonTable' | 'characterInputMap' | 'operatorConfigPageCache' | 'allBuffList'>;

export function timelineCatalogWarnings(payload: TimelineCatalogInputs): string[] {
  const buttons = Object.values(payload.skillButtonTable);
  const usedBuffs = new Set(buttons.flatMap(button => button.selectedBuff || []));
  const warnings = new Set<string>();
  if (payload.allBuffList.some(buff => usedBuffs.has(buff.id) && isLegacyArrowfieldFragility(buff))) {
    warnings.add('箭阵自然爆发易伤沿用旧存档的计算范围。移除后重新挂载的易伤只作用于自然爆发。');
  }
  const latest = latestCatalogVersion();
  const pinned = payload.officialDataVersion || '';
  if (!latest) return [...warnings];
  if (buttons.some(button => (button.characterId === 'tifeng' || button.characterName === '提弗洛斯')
      && button.skillType === 'E' && !button.combatFacts?.currentPeriodicDamage)) {
    const next = row(library(OFFICIAL_LIBRARY_KEYS[0], AVAILABLE_CATALOG, 'next').tifeng);
    const nextTick = row(row(row(row(next.skills)['skill-E-1']).hitMeta).hit2).perHitLevels;
    if (nextTick) warnings.add('「野棘丛生」已有单跳倍率。此排轴保留旧资料的倍率和跳数。');
  }
  const missingCatalog = Boolean(pinned && !hasCatalog(pinned));
  if (!missingCatalog && OFFICIAL_LIBRARY_KEYS.every(key => readCatalogItem(key, pinned) === readCatalogItem(key, AVAILABLE_CATALOG))) return [...warnings];
  if (missingCatalog) warnings.add('本机缺少这条排轴使用的官方资料版本，部分原值无法核对。');
  const [operators, weapons, equipment, buffs] = OFFICIAL_LIBRARY_KEYS.map(key =>
    ({ old: library(key, pinned, 'old'), next: library(key, AVAILABLE_CATALOG, 'next') }));
  const oldGear = equipmentIndex(equipment.old);
  const newGear = equipmentIndex(equipment.next);
  for (const id of payload.selectedCharacters) {
    const old = row(operators.old[id]);
    const next = row(operators.next[id]);
    const name = String(old.name || next.name || id);
    if (!next.id || !old.id) {
      warnings.add(`${name}：${!next.id ? '新版官方库中没有此干员' : '缺少原干员资料，无法核对'}。`);
    } else {
      const panelKeys = ['attributes', 'mainStat', 'subStat', 'element', 'potentialModifiers', 'manualPotentialBuffs', 'buffs'];
      if (panelKeys.some(key => differs(old[key], next[key]))) warnings.add(`${name}的属性或干员效果与新版不同。`);
      if (!old.skills || !next.skills || !old.attributes || !next.attributes) {
        warnings.add(`${name}：角色资料不完整，无法核对技能。`);
        continue;
      }
      const original = buildRuntimeOperatorTemplateFromDraft(structuredClone(old) as unknown as OperatorDraft);
      const updated = buildRuntimeOperatorTemplateFromDraft(structuredClone(next) as unknown as OperatorDraft);
      const actorButtons = buttons.filter(b => (b.characterId || b.characterName) === id || b.characterName === name);
      const legacyLayer = actorButtons.some(b => isLegacyOperatorConditionalSkill(id, b.runtimeSkillId));
      const input = payload.characterInputMap[id];
      for (const stored of actorButtons) {
        const button = { ...stored, characterId: id, skillType: stored.skillType as SkillType };
        const cards = payload.allBuffList.filter(card => stored.selectedBuff?.includes(card.id)
          && !stored.panelConfig?.globallyDisabledBuffIds?.includes(card.id));
        const manual = Boolean(stored.combatFacts?.manualOperatorBuffs || cards.some(card => card.manualOperatorCard));
        const resolve = (template: typeof original, missing: boolean) => {
          const damage = resolveCatalogSkillDamage(button, template, input, missing, legacyLayer, manual,
            stored.combatFacts?.mingheSprintHits, stored.combatFacts?.currentPeriodicDamage);
          if (!damage) return null;
          const scope = configuredSkill(id, damage.runtimeSkillId, legacyLayer, template, manual, input);
          const buffs = resolveOperatorActionBuffs(cards, scope);
          return { buffs, hits: damage.hits.map(hit => manualHit(hit, id, damage.runtimeSkillId, buffs)) };
        };
        const label = `${name} · ${button.skillDisplayName || button.skillType}`;
        if (!resolveRuntimeTemplateSkill(button, updated)) { warnings.add(`${label}：新版中找不到原技能。`); continue; }
        const before = resolve(original, missingCatalog);
        const after = resolve(updated, false)!;
        if (!before) { warnings.add(`${label}：缺少原技能数据，无法核对。`); continue; }
        if (differs(before.buffs, after.buffs)) warnings.add(`${label}的技能效果与新版不同。`);
        if (before.hits.length !== after.hits.length) warnings.add(`${label}的伤害段数与新版不同。`);
        for (const hit of before.hits) {
          const other = after.hits.find(h => h.key === hit.key);
          if (!other || other.skillType !== hit.skillType || other.element !== hit.element) {
            warnings.add(`${label}的伤害段与新版不同。`);
          }
          if (other && hit.multiplier !== other.multiplier) {
            warnings.add(`${label} · ${hit.displayName || hit.key}倍率：本轴 ${hit.multiplier}，新版 ${other.multiplier}。`);
          }
        }
      }
    }
    const config = payload.operatorConfigPageCache[id];
    const weapon = config?.weapon.name || payload.characterInputMap[id]?.weapon?.name;
    if (weapon && differs(byIdOrName(weapons.old, weapon), byIdOrName(weapons.next, weapon))) {
      warnings.add(`${name}的武器「${weapon}」资料与新版不同。`);
    }
    for (const piece of config?.equipment.pieces || []) {
      const a = oldGear.get(piece.equipmentId);
      const b = newGear.get(piece.equipmentId);
      if (differs(a?.item, b?.item) || differs(a?.set.threePieceBuffs, b?.set.threePieceBuffs)
          || differs(a?.set.threePieceBuff, b?.set.threePieceBuff)) {
        warnings.add(`${name}的装备「${piece.name}」或套装效果与新版不同。`);
      }
    }
  }
  const oldEffects = effectIndex(buffs.old);
  const newEffects = effectIndex(buffs.next);
  for (const buff of payload.allBuffList.filter(buff => usedBuffs.has(buff.id))) {
    const key = buff.libraryRef || JSON.stringify([buff.sourceName, buff.name]);
    if (differs(oldEffects.get(key), newEffects.get(key))) warnings.add(`Buff「${buff.displayName || buff.name}」与新版不同。`);
  }
  return [...warnings];
}
