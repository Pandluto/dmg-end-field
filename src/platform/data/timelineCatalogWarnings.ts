import type { TimelineSnapshotPayload } from '../../utils/timelineSnapshotStorage';
import type { SandboxSkillHit } from '../../types';
import type { OperatorDraft } from '../../core/templates/operatorTemplate';
import { buildRuntimeOperatorTemplateFromDraft } from '../../core/services/operatorTemplateAdapter';
import { OFFICIAL_LIBRARY_KEYS } from '../resources/resourceReleaseCore';
import { hasCatalog, latestCatalogVersion, readCatalogItem } from './officialCatalog';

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
function library(key: string, version: string, side: 'old' | 'next'): Row {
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
function effectsByName(groups: Row) {
  const result = new Map<string, Row>();
  for (const group of Object.values(groups).map(row)) {
    for (const item of Object.values(row(group.items)).map(row)) {
      for (const [key, effect] of Object.entries(row(item.effects))) {
        const e = row(effect);
        result.set(JSON.stringify([e.sourceName || item.sourceName || group.sourceName || group.name, e.name || key]), e);
      }
    }
  }
  return result;
}

type TimelineCatalogInputs = Pick<TimelineSnapshotPayload, 'officialDataVersion' | 'selectedCharacters'
  | 'skillButtonTable' | 'characterInputMap' | 'operatorConfigPageCache' | 'allBuffList'>;

export function timelineCatalogWarnings(payload: TimelineCatalogInputs): string[] {
  const latest = latestCatalogVersion();
  const pinned = payload.officialDataVersion || '';
  if (!latest || latest === pinned) return [];
  const warnings = new Set<string>();
  if (pinned && !hasCatalog(pinned)) warnings.add('本机缺少这条排轴使用的官方资料版本，部分原值无法核对。');
  const [operators, weapons, equipment, buffs] = OFFICIAL_LIBRARY_KEYS.map(key =>
    ({ old: library(key, pinned, 'old'), next: library(key, latest, 'next') }));
  const oldGear = equipmentIndex(equipment.old);
  const newGear = equipmentIndex(equipment.next);
  const buttons = Object.values(payload.skillButtonTable);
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
      for (const button of buttons.filter(b => (b.characterId || b.characterName) === id || b.characterName === name)) {
        const find = (skills: typeof original.skills) => skills.find(skill => skill.id === button.runtimeSkillId)
          ?? (!button.runtimeSkillId ? skills.find(skill => skill.buttonType === button.skillType) : undefined);
        const before = find(original.skills);
        const after = find(updated.skills);
        const label = `${name} · ${button.skillDisplayName || before?.displayName || button.skillType}`;
        if (!after) { warnings.add(`${label}：新版中找不到原技能。`); continue; }
        const saved = button.customHits;
        const oldHits = (!pinned || !hasCatalog(pinned)) && saved?.length && saved.every(hit => hit.levels && Object.keys(hit.levels).length)
          ? saved : before?.hits;
        if (!oldHits) { warnings.add(`${label}：缺少原技能数据，无法核对。`); continue; }
        const levels = payload.characterInputMap[id]?.skillLevels;
        const rate = (hit: SandboxSkillHit) => hit.levels?.[levels?.[hit.levelSourceType ?? hit.skillType] ?? 'M3'] ?? hit.multiplier;
        if (!pinned && !saved?.length && differs(before?.hits, after.hits)) {
          warnings.add(`${label}：旧档未记录技能倍率，无法核对创建时的原值。`);
        }
        if (oldHits.length !== after.hits.length) warnings.add(`${label}的伤害段数与新版不同。`);
        for (const hit of oldHits) {
          const other = after.hits.find(h => h.key === hit.key);
          if (!other || other.skillType !== hit.skillType || other.element !== hit.element) {
            warnings.add(`${label}的伤害段与新版不同。`);
          }
          if (other && rate(hit) !== rate(other)) {
            warnings.add(`${label} · ${hit.displayName || hit.key}倍率：本轴 ${rate(hit)}，新版 ${rate(other)}。`);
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
  const usedBuffs = new Set(buttons.flatMap(button => button.selectedBuff || []));
  const oldEffects = effectsByName(buffs.old);
  const newEffects = effectsByName(buffs.next);
  for (const buff of payload.allBuffList.filter(buff => usedBuffs.has(buff.id))) {
    const key = JSON.stringify([buff.sourceName, buff.name]);
    if (differs(oldEffects.get(key), newEffects.get(key))) warnings.add(`Buff「${buff.displayName || buff.name}」与新版不同。`);
  }
  return [...warnings];
}
