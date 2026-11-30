import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { findEffectBlocks } from '../effect-knowledge-format.mjs';
import { equipmentAffixSource } from './ake-equipment-values.mjs';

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
    keys: [...body.matchAll(/效果\.\d+=(?:SkillPatchTable|PotentialTalentEffectTable):[^ #·]+#([\w.]+)/g)].map(entry => entry[1]),
  }));
}

export async function reconcileRelease({ version, archive, published, generated, docs, equipmentSources = new Map() }) {
  const issues = [];
  const coverage = { operators: 0, operatorSkillRows: 0, weapons: 0, weaponRankValues: 0, 'gear-sets': 0, equipmentPieces: 0, equipmentRankValues: 0, setEffects: 0 };
  const sourceOnly = [];
  const diff = (code, item, field, publicValue, packageValue) => issues.push({ code, item, field, publicValue, packageValue });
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
          const options = matching.map(candidate => Object.values(candidate.hitMeta ?? {}).map(hit => hit.levels?.M3));
          const [primary, ...additional] = skill.multipliers.split('；').map(numbers);
          coverage.operatorSkillRows++;
          const matchesPrimary = options.some(values => primary.length ? same(primary, values) : values.every(value => value === 0));
          if (!matchesPrimary) diff('skill-multiplier', row.name, `${skill.name} / M3`, primary, options);
          // Extra conditional groups in the public display can be independent Buffs or game-only formulas.
          for (const values of additional) {
            if (!options.some(option => same(values, option))) sourceOnly.push({ item: row.name, field: skill.name,
              publicValue: values, packageValue: options, reason: '公开条件倍率；工作台主按钮没有同档字段' });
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
            const effectKey = ref?.keys[series];
            const primary = row.skills?.[stat ? `skill${stat}` : 'skill3'];
            if (stat === '2' && effectKey === 'atk_up' && primary?.statType !== 'flatAtk') {
              diff('weapon-stat-type', row.name, `${effect.name} / 固定攻击力`, 'flatAtk', primary?.statType ?? null);
            }
            const structured = stat ? primary?.levels : primary?.effects?.[effectKey]?.levels;
            const valueAt = (levels, rank) => typeof levels?.[rank] === 'number' ? levels[rank] : levels?.[rank]?.value;
            let actual = RANKS.map(rank => valueAt(structured, rank));
            if (!structured && !stat) {
              const alternatives = Object.values(primary?.effects ?? {}).map(candidate => RANKS.map(rank => valueAt(candidate.levels, rank)));
              const matching = alternatives.find(option => same(values, option));
              // Legacy weapons may only retain the effect in their per-rank descriptions.
              actual = matching ?? RANKS.map((rank, index) => {
                const description = primary?.levels?.[rank]?.description ?? '';
                return numbers(description).find(value => equal(value, values[index]));
              });
              if (!matching && same(values, actual)) sourceOnly.push({ item: row.name, field: effect.name, sourceKey: effectKey,
                publicValue: values, packageValue: actual, reason: '旧武器逐档文本，资料包没有效果原键' });
            }
            coverage.weaponRankValues += RANKS.length;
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
          const mounted = Object.values(row.threePieceBuffs ?? {}).filter(buff => effect.fields['工作台']?.includes(buff.name));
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
          } else sourceOnly.push({ item: row.name, field: effect.name, publicValue: values, packageValue: null,
            reason: '套装效果没有按公开页面名称保存的同名按钮' });
        }
      }
    }
  }
  return { version, ok: issues.length === 0, coverage, issues, sourceOnly };
}
