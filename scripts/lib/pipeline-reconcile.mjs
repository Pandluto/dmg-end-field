import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findEffectBlocks } from '../effect-knowledge-format.mjs';
import { equipmentAffixSource } from './ake-equipment-values.mjs';
import { fixedGearEffectMappings, gearDescriptionEffects, weaponEffectMappings } from '../data/ake-workbench-effect-mappings.mjs';
import { auditMappedEffects, mingheSprint, sourceValues, weaponRanks } from './ake-workbench-effect-audit.mjs';
import { readTyphoeaArrowfield, typhoeaArrowfield } from './ake-typhoea-multiplier-corrections.mjs';

const prefix = '/api/ai/v1/';
const collections = {
  operators: 'def.operator-editor.library.v1',
  weapons: 'def.weapon-sheet.library.v1',
  'gear-sets': 'def.equipment-sheet.library.v1',
};
const token = String.raw`[+−-]?\d+(?:\.\d+)?\s*[%％]?`;
const numberCells = text => (text.match(new RegExp(token, 'g')) ?? []).map(cell => {
  const clean = cell.trim().replace('−', '-');
  const percent = /[%％]$/.test(clean);
  const numeral = percent ? clean.slice(0, -1).trimEnd() : clean;
  const scale = percent ? 100 : 1;
  return { value: Number(numeral) / scale, step: 10 ** -(numeral.split('.')[1]?.length ?? 0) / scale };
});
const numbers = text => numberCells(text).map(cell => cell.value);
const ranks = (count, first) => Array.from({ length: count }, (_, i) => String(i + first));
const RANKS = ranks(9, 1);
const EQUIPMENT_LEVELS = ranks(4, 0);
const equal = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 0.000001;
const same = (a, b) => a.length === b.length && a.every((value, i) => equal(value, b[i]));
const sameSourceRanks = (a, b) => a.length === b.length && a.every((value, i) => Number.isFinite(b[i])
  && Math.abs(value - b[i]) <= 4 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(b[i])));
const sameDisplayRanks = (source, display) => source.length === display.length && source.every((value, i) => {
  const cell = display[i];
  // The display text may be rounded and the game display table may be float32.
  return Math.abs(value - cell.value) <= cell.step / 2 + Math.abs(value) * 2 ** -23;
});
const expandSingleRank = values => values.length === 1 ? EQUIPMENT_LEVELS.map(() => values[0]) : values;

export async function readStaticReference(root) {
  const routes = new Map();
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(fullPath);
      else if (entry.isFile() && entry.name.endsWith('.json')) {
        routes.set(prefix + path.relative(root, fullPath).split(path.sep).join('/'), JSON.parse(await readFile(fullPath, 'utf8')));
      }
    }
  }
  await visit(root);
  return routes;
}

async function sourceEffects(docs, group, name) {
  const text = (await readFile(path.join(docs, group, `${name}.md`), 'utf8')).replaceAll('\r\n', '\n');
  return findEffectBlocks(text).map(([, , id, body]) => ({ id,
    keys: [...body.matchAll(/效果\.\d+=(?:SkillPatchTable|PotentialTalentEffectTable):([\w-]+)(?:@\*|@\d+)?#([\w.]+)/g)]
      .map(([, source, key]) => ({ source, key })),
  }));
}

export function auditArrowfieldTicks(tifeng, skillPatches, arrowfieldExecution) {
  const { skill: combo, hit: arrowfieldHit, effect: tickEffect } = typhoeaArrowfield;
  const fieldEffect = tifeng?.buffs?.skill?.effects?.[tickEffect];
  const issues = [];
  let ranks = 0;
  const diff = (code, item, field, publicValue, packageValue) => issues.push({ code, item, field, publicValue, packageValue });
  if (tifeng && skillPatches) {
    if (!arrowfieldExecution) {
      diff('periodic-execution', tifeng.name, '野棘丛生', '箭阵执行数据', null);
    } else {
      const { totals, maxTicks } = readTyphoeaArrowfield(skillPatches, arrowfieldExecution);
      const first = tifeng.skills?.[combo]?.hitMeta?.[arrowfieldHit]?.perHitLevels;
      const added = fieldEffect?.levels;
      const cap = fieldEffect?.maxStacks;
      ranks = Object.keys(totals).length;
      if (cap !== maxTicks - 1 || fieldEffect?.defaultForSkillId !== combo || fieldEffect?.levelSourceSkill !== 'E' ||
          fieldEffect?.category !== 'countable' || fieldEffect?.effectKind !== 'extraHit' || !equal(fieldEffect?.extraHitConfig?.baseMultiplier, added?.M3)) {
        diff('periodic-tick-config', tifeng.name, '野棘丛生 / 默认追加跳数', maxTicks - 1, cap ?? null);
      }
      for (const [rank, total] of Object.entries(totals)) {
        const firstTotal = first?.[rank] * maxTicks;
        const addedTotal = added?.[rank] * maxTicks;
        if (!sameSourceRanks([total, total], [firstTotal, addedTotal])) {
          diff('periodic-tick-total', tifeng.name, `野棘丛生 / ${rank}`, total,
            { firstTotal: Number.isFinite(firstTotal) ? firstTotal : null, addedTotal: Number.isFinite(addedTotal) ? addedTotal : null });
        }
      }
    }
  }
  return { ranks, issues };
}

export async function reconcileRelease({ version, archive, published, generated, docs, equipmentSources = new Map(), skillPatches, arrowfieldExecution }) {
  const issues = [];
  const coverage = { operators: 0, operatorSkillRows: 0, weapons: 0, weaponRankValues: 0, 'gear-sets': 0, equipmentPieces: 0, equipmentRankValues: 0, setEffects: 0 };
  const sourceOnly = [];
  const mapped = skillPatches ? auditMappedEffects(archive, skillPatches) : { checks: [], issues: [] };
  issues.push(...mapped.issues);
  const descriptionOnly = (item, field, publicValue, packageValue, reason, sourceKey) =>
    sourceOnly.push({ kind: '说明项', item, field, publicValue, packageValue, reason, sourceKey });
  const diff = (code, item, field, publicValue, packageValue) => issues.push({ code, item, field, publicValue, packageValue });
  const { operator: tif, skill: combo, hit: arrowfieldHit, effect: tickEffect } = typhoeaArrowfield;
  const tifeng = archive.storage.local[collections.operators][tif];
  const fieldEffect = tifeng?.buffs?.skill?.effects?.[tickEffect];
  const periodic = auditArrowfieldTicks(tifeng, skillPatches, arrowfieldExecution);
  if (periodic.ranks) coverage.periodicSkillRanks = periodic.ranks;
  issues.push(...periodic.issues);
  const manifest = published.get(`${prefix}manifest.json`);
  if (manifest?.officialResourceVersion !== version) diff('reference-version', 'manifest.json', 'officialResourceVersion', manifest?.officialResourceVersion ?? null, version);
  const sameVersion = manifest?.officialResourceVersion === version;
  const compareOutput = (href, actual, expected, key = '') => {
    if (isDeepStrictEqual(actual, expected)) return;
    if (actual && expected && typeof actual === 'object' && typeof expected === 'object' && Array.isArray(actual) === Array.isArray(expected)) {
      for (const name of new Set([...Object.keys(actual), ...Object.keys(expected)])) compareOutput(href, actual[name], expected[name], key ? `${key}.${name}` : name);
    } else diff('reference-content', href, key || '公开文件', actual ?? null, expected ?? null);
  };
  for (const href of new Set([...generated.keys(), ...published.keys()])) {
    if (href === `${prefix}manifest.json`) continue;
    compareOutput(href, published.get(href), generated.get(href));
  }
  if (sameVersion) {
    const comparableManifest = m => { const { generatedAt, ...body } = m; return body; };
    const expectedManifest = comparableManifest(generated.get(`${prefix}manifest.json`));
    if (!isDeepStrictEqual(comparableManifest(manifest), expectedManifest)) diff('reference-manifest', 'manifest.json', '资源索引', comparableManifest(manifest), expectedManifest);
  }

  for (const [group, key] of Object.entries(collections)) {
    const href = `${prefix}${group}.json`;
    const entries = published.get(href)?.items ?? [];
    const ids = new Map(entries.map(entry => [entry.id, entry]));
    const library = archive.storage.local[key];
    const rows = group === 'gear-sets' ? library.gearSets : library;
    if (ids.size !== entries.length) diff('duplicate-id', group, '条目', entries.length, ids.size);
    if (manifest?.resources?.[group]?.href !== href) diff('collection-link', group, '清单链接', manifest?.resources?.[group]?.href ?? null, href);
    for (const id of new Set([...Object.keys(rows), ...ids.keys()])) {
      const row = rows[id];
      const index = ids.get(id);
      const publicItem = published.get(`${prefix}${group}/${id}.json`);
      if (!row || !index || !publicItem || publicItem.id !== id || index.name !== row.name || publicItem.name !== row.name) {
        diff('catalog-membership', `${group}/${id}`, 'ID / 名称', index?.name ?? null, row?.name ?? null);
        continue;
      }
      coverage[group]++;
      if (group === 'operators') {
        for (const skill of publicItem.skills) {
          const type = /^[ABEQ]/.exec(skill.name)?.[0];
          const matching = Object.values(row.skills).filter(candidate => candidate.buttonType === type && skill.buttons.includes(candidate.displayName));
          const options = matching.map(candidate => Object.entries(candidate.hitMeta ?? {}).map(([key, hit]) =>
            id === tif && candidate === row.skills[combo] && key === arrowfieldHit && Number.isInteger(fieldEffect?.maxStacks)
              ? hit.perHitLevels?.M3 * (fieldEffect.maxStacks + 1) : hit.levels?.M3));
          const [primary, ...additional] = skill.multipliers.split('；').map(numbers);
          coverage.operatorSkillRows++;
          const matchesPrimary = options.some(values => primary.length ? same(primary, values) : values.every(value => value === 0));
          if (!matchesPrimary) diff('skill-multiplier', row.name, `${skill.name} / M3`, primary, options);
          for (const values of additional) {
            const isSprint = skillPatches && id === mingheSprint.operator && type === 'Q'
              && same(values, [sourceValues(skillPatches, mingheSprint.source, 12)[mingheSprint.key]]);
            if (!isSprint && !options.some(option => same(values, option))) {
              diff('unmapped-skill-effect', row.name, skill.name, values, options);
            }
          }
        }
      } else if (group === 'weapons') {
        const refs = await sourceEffects(docs, group, row.name);
        for (const [i, effect] of publicItem.effects.entries()) {
          const lists = [...effect.fields['效果'].matchAll(new RegExp(`${token}(?:\\s*/\\s*${token}){8}`, 'g'))].map(match => numbers(match[0]));
          if (!lists.length) continue;
          const ref = refs[i];
          const stat = /\.stat\.(\d+)$/.exec(ref?.id ?? '')?.[1] ?? /面板武器词条 ([12])/.exec(effect.fields['工作台'] ?? '')?.[1];
          for (const [series, values] of lists.entries()) {
            const sourceRef = ref?.keys[series];
            const effectKey = sourceRef?.key;
            const primary = row.skills?.[stat ? `skill${stat}` : 'skill3'];
            coverage.weaponRankValues += RANKS.length;
            const mapping = skillPatches && weaponEffectMappings[id];
            if (!stat && mapping && mapping.source === sourceRef?.source) {
              if (Object.values(mapping.buttons).some(terms => Object.hasOwn(terms, effectKey))) continue;
              const note = mapping.descriptions?.[effectKey];
              if (note) {
                // The displayed description is checked against the original
                // fields by stage 2. Report the original ranks alongside the text.
                const source = weaponRanks.map(rank => sourceValues(skillPatches, mapping.source, rank)[effectKey]);
                if (!same(source, values)) diff('weapon-description-rank', row.name, effect.name, source, values);
                descriptionOnly(row.name, effect.name, source,
                  RANKS.map(rank => primary?.levels?.[rank]?.description ?? null), note, `${mapping.source}#${effectKey}`);
                continue;
              }
              diff('unmapped-weapon-effect', row.name, effect.name, values, effectKey ?? null);
              continue;
            }
            if (stat === '2' && effectKey === 'atk_up' && primary?.statType !== 'flatAtk') {
              diff('weapon-stat-type', row.name, `${effect.name} / 固定攻击力`, 'flatAtk', primary?.statType ?? null);
            }
            const structured = stat ? primary?.levels : primary?.effects?.[effectKey]?.levels;
            const valueAt = (levels, rank) => typeof levels?.[rank] === 'number' ? levels[rank] : levels?.[rank]?.value;
            let actual = RANKS.map(rank => valueAt(structured, rank));
            if (!structured && !stat) {
              const alternatives = Object.values(primary?.effects ?? {}).map(candidate => RANKS.map(rank => valueAt(candidate.levels, rank)));
              const matching = alternatives.find(option => same(values, option));
              if (matching) actual = matching;
            }
            if (!same(values, actual)) diff('weapon-rank', row.name, `${effect.name} / ${effectKey ?? ref?.id ?? i} / R1–R9`, values, actual);
          }
        }
      } else {
        const byName = new Map(Object.values(row.equipments).map(piece => [piece.name, piece]));
        const pieceNames = publicItem.pieces.map(piece => piece.name);
        if (new Set(pieceNames).size !== byName.size || pieceNames.length !== byName.size) diff('equipment-membership', row.name, '套装装备', pieceNames, [...byName.keys()]);
        for (const piece of publicItem.pieces) {
          const candidate = byName.get(piece.name);
          if (!candidate) { diff('equipment-membership', row.name, piece.name, piece.name, null); continue; }
          coverage.equipmentPieces++;
          const source = equipmentSources.get(piece.name);
          const defense = source?.displayBaseAttrModifier.attrValue ?? piece.defense;
          if (equipmentSources.size && !source) diff('equipment-source', piece.name, '原表装备', piece.name, null);
          if (!sameSourceRanks([defense], [candidate.fixedStat?.value])) diff('equipment-defense', piece.name, '基础防御', defense, candidate.fixedStat?.value ?? null);
          const affixes = Object.values(candidate.effects);
          if (affixes.length !== piece.attributes.length) diff('equipment-affix-count', piece.name, '词条数', piece.attributes.length, affixes.length);
          for (const [i, attribute] of piece.attributes.entries()) {
            const effect = affixes[i];
            const values = numbers(attribute);
            const actual = EQUIPMENT_LEVELS.map(level => effect?.levels?.[level]);
            coverage.equipmentRankValues += EQUIPMENT_LEVELS.length;
            if (source) {
              const sourceAttr = source.displayAttrModifiers[i];
              if (!sourceAttr) { diff('equipment-source', piece.name, effect?.effectId, attribute, null); continue; }
              const { incoming, values: expected } = equipmentAffixSource(source, sourceAttr);
              const displayed = incoming ? [...expected.map(value => 1 - value), ...expected] : expected;
              if (!sameDisplayRanks(displayed, expandSingleRank(numberCells(attribute)))) {
                diff('equipment-display', piece.name, `${effect?.effectId} / 展示档值`, values, displayed);
              }
              if (!sameSourceRanks(expected, actual)) diff('equipment-rank', piece.name, `${effect?.effectId} / L0–L3`, expected, actual);
              continue;
            }
            if (values.length === 8 && attribute.includes('等效减免')) {
              const incoming = values.slice(0, 4);
              const reduction = values.slice(4);
              if ((!same(incoming, actual) && !same(reduction, actual)) || !same(reduction, incoming.map(value => 1 - value))) {
                diff('equipment-rank', piece.name, `${effect?.effectId} / L0–L3 承伤与减免`, values, actual);
              }
            } else if (!same(values, actual)) diff('equipment-rank', piece.name, `${effect?.effectId} / L0–L3`, values, actual);
          }
        }
        for (const effect of publicItem.effects) {
          const fixed = skillPatches && fixedGearEffectMappings[id];
          if (fixed && effect.name === fixed.field) { coverage.setEffects++; continue; }
          const mounted = Object.values(row.threePieceBuffs ?? {}).filter(buff => effect.fields['工作台']?.includes(buff.name.trim()));
          const values = numbers(effect.fields['效果']);
          if (!values.length) continue;
          if (mounted.length) {
            coverage.setEffects++;
            for (const buff of mounted) {
              const stacks = /(?:^|·)(\d+)层(?=[·\d])/.exec(buff.name)?.[1];
              const factor = /层(\d+(?:\.\d+)?)倍/.exec(buff.name)?.[1];
              const source = effect.fields['效果'];
              let publicValues = values;
              let packageValues = [buff.value];
              if (buff.effectKind === 'extraHit') {
                packageValues = [buff.extraHitConfig?.baseMultiplier, buff.extraHitConfig?.imbalanceValue].filter(Number.isFinite);
              } else if (buff.type === 'damageReduction' && /承受|受到|承伤/.test(source)) {
                packageValues = [1 - buff.value];
              } else if (stacks && /每层/.test(source)) {
                publicValues = [values[0] * Number(stacks) * Number(factor ?? 1)];
              }
              if (!packageValues.length || !packageValues.every(actual => publicValues.some(value => equal(value, actual)))) {
                diff('set-effect', row.name, `${effect.name} / ${buff.effectId}`, publicValues, packageValues);
              }
            }
          } else {
            const note = gearDescriptionEffects[id]?.[effect.name];
            if (note) descriptionOnly(row.name, effect.name, values, null, note);
            else diff('unmapped-set-effect', row.name, effect.name, values, null);
          }
        }
      }
    }
  }
  return { version, ok: issues.length === 0, coverage, issues, sourceOnly, mappedEffects: mapped.checks };
}
