import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { auditLegacyMcp } from './lib/audit-ake-legacy-mcp.mjs';
import { auditOperatorValues, readAkeJson } from './lib/audit-ake-operator-values.mjs';
import { auditWeaponTypes } from './lib/audit-weapon-types.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const operatorLibrary = 'def.operator-editor.library.v1';
const weaponLibrary = 'def.weapon-sheet.library.v1';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const parseJson = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

const help = `npm run data:ake-audit -- --ake <原表目录> --candidate <ShareData.json|物化目录>
  --published <正式ShareData.json|正式物化目录> --timeline-baseline-root <正式结算代码的 checkout>
  [--public-pages <公开技能页快照目录>] [--changes <导入环节 changes.json>]
  [--timeline-baseline <单独的老排轴基线 JSON>] [--timeline-fixtures-root <旧排轴样本仓库>]
  [--report <JSON 结果文件>] [--rehearsal]

默认正式模式要求公开页快照、正式数据字节一致、历史 MCP 校验和 28 份旧排轴逐份等值。
演练模式要求 --changes，可从原表展示行核倍率并报告与正式包的预期差异。`;

function loadVerifiedFile(root, descriptor) {
  if (!descriptor || typeof descriptor.path !== 'string' || !descriptor.path) throw new Error('发布清单文件路径无效');
  const file = fs.realpathSync(path.resolve(root, descriptor.path));
  const relative = path.relative(root, file);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`发布路径离开了物化目录：${descriptor.path}`);
  }
  const bytes = fs.readFileSync(file);
  if (bytes.length !== descriptor.size || sha256(bytes) !== descriptor.sha256) {
    throw new Error(`发布文件大小或 SHA-256 不匹配：${descriptor.path}`);
  }
  return { file, bytes };
}

function loadShareData(input) {
  const source = fs.realpathSync(input);
  const { file, bytes, releaseVersion } = fs.statSync(source).isDirectory() ? (() => {
    const channel = parseJson(fs.readFileSync(path.join(source, 'resources/stable.json')));
    const manifest = parseJson(loadVerifiedFile(source, channel.releaseManifest).bytes);
    if (channel.type !== 'dmg.resource-channel.v1' || channel.channel !== 'stable'
      || manifest.type !== 'dmg.resource-deployment.v1' || manifest.releaseVersion !== channel.releaseVersion) {
      throw new Error(`稳定通道和发布清单不一致：${input}`);
    }
    const data = loadVerifiedFile(source, manifest.data?.file);
    const delivery = parseJson(loadVerifiedFile(source, manifest.delivery?.dataManifest).bytes);
    const entry = delivery.files.find(item => item.path === manifest.data.file.path);
    if (!entry || delivery.releaseVersion !== channel.releaseVersion) throw new Error(`资料下载清单版本不一致：${input}`);
    const download = loadVerifiedFile(source, { ...entry, path: entry.downloadPath || entry.path });
    if (!download.bytes.equals(data.bytes)) throw new Error(`正式数据别名与下载文件不同：${input}`);
    return { ...data, releaseVersion: channel.releaseVersion };
  })() : { file: source, bytes: fs.readFileSync(source) };
  const archive = parseJson(bytes);
  const operators = archive.storage?.local?.[operatorLibrary];
  if (archive.type !== 'def.localdata.archive.v1' || !isRecord(operators) || Object.keys(operators).length === 0) {
    throw new Error(`无效 Share Data 或干员库为空：${input}`);
  }
  return { file, bytes, archive, operators, releaseVersion };
}

function compareValues(candidate, published, field, output) {
  if (isDeepStrictEqual(candidate, published)) return;
  if (isRecord(candidate) && isRecord(published)) {
    for (const key of new Set([...Object.keys(published), ...Object.keys(candidate)])) {
      compareValues(Object.hasOwn(candidate, key) ? candidate[key] : undefined,
        Object.hasOwn(published, key) ? published[key] : undefined, [...field, key], output);
    }
    return;
  }
  if (Array.isArray(candidate) && Array.isArray(published) && candidate.length === published.length) {
    candidate.forEach((value, index) => compareValues(value, published[index], [...field, index], output));
    return;
  }
  const describe = value => Array.isArray(value) ? { entries: value.length }
    : isRecord(value) ? { name: value.name, fields: Object.keys(value) } : value;
  output.push({ field, change: candidate === undefined ? 'removed' : published === undefined ? 'added' : 'updated',
    published: describe(published), candidate: describe(candidate) });
}

function compareShareData(candidate, published) {
  const identical = candidate.bytes.equals(published.bytes);
  const differences = [];
  if (!identical) compareValues(candidate.archive, published.archive, [], differences);
  let firstDifferentOffset = null;
  if (!identical) {
    const sharedLength = Math.min(candidate.bytes.length, published.bytes.length);
    firstDifferentOffset = 0;
    while (firstDifferentOffset < sharedLength && candidate.bytes[firstDifferentOffset] === published.bytes[firstDifferentOffset]) {
      firstDifferentOffset += 1;
    }
  }
  return {
    identical, firstDifferentOffset, kind: identical ? 'identical' : differences.length ? 'data' : 'serialization',
    candidate: { releaseVersion: candidate.releaseVersion, size: candidate.bytes.length, sha256: sha256(candidate.bytes) },
    published: { releaseVersion: published.releaseVersion, size: published.bytes.length, sha256: sha256(published.bytes) },
    differences,
  };
}

async function capture(task) {
  try {
    return await task();
  } catch (error) {
    return { executionFailed: true, issues: [error instanceof Error ? error.message : String(error)] };
  }
}

function importedOperatorIds(changesPath) {
  if (!changesPath) return undefined;
  const changes = readAkeJson(changesPath);
  if (!Array.isArray(changes.operators)) throw new Error('changes.json 缺少 operators 数组');
  const ids = new Map();
  for (const record of changes.operators) {
    const id = typeof record === 'string' ? record : record?.id;
    const sourceId = record?.sourceId ?? id;
    if (typeof id !== 'string' || !id.trim() || typeof sourceId !== 'string' || !sourceId.trim()) {
      throw new Error('changes.json 含无效干员 ID 或原表 ID');
    }
    if (ids.has(id) && ids.get(id) !== sourceId) throw new Error(`changes.json 中干员 ${id} 有多个原表 ID`);
    ids.set(id, sourceId);
  }
  return [...ids].map(([id, sourceId]) => ({ id, sourceId }));
}

async function main() {
  const { values: options } = parseArgs({ options: {
    ake: { type: 'string' }, candidate: { type: 'string' }, published: { type: 'string' },
    'public-pages': { type: 'string' }, changes: { type: 'string' }, report: { type: 'string' },
    'timeline-baseline-root': { type: 'string' }, 'timeline-baseline': { type: 'string' }, 'timeline-fixtures-root': { type: 'string' },
    rehearsal: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (options.help) {
    console.log(help);
    return;
  }
  for (const key of ['ake', 'candidate', 'published', 'timeline-baseline-root']) {
    if (!options[key]) throw new Error(`缺少 --${key}。使用 --help 查看参数。`);
  }
  if (!options['public-pages'] && !options.rehearsal) throw new Error('正式审计缺少 --public-pages');
  const requested = importedOperatorIds(options.changes);
  if (options.rehearsal && !requested) throw new Error('演练必须传入 --changes');
  const hasExplicitTargets = requested?.length || (options.rehearsal && !options['public-pages']);

  const candidate = loadShareData(options.candidate);
  const published = loadShareData(options.published);
  const comparison = compareShareData(candidate, published);
  const [operatorValues, legacyMcp, legacyTimelines] = await Promise.all([
    capture(() => auditOperatorValues({ operators: candidate.operators, akeDirectory: options.ake,
      publicPagesDirectory: options['public-pages'],
      requestedOperatorIds: hasExplicitTargets ? requested : undefined,
      allowRawOnly: Boolean(options.rehearsal) })),
    capture(() => auditLegacyMcp({ operators: candidate.operators, repoRoot })),
    capture(async () => {
      const { auditLegacyTimelines } = await import('./lib/audit-ake-legacy-timelines.mjs');
      return auditLegacyTimelines({ candidatePath: candidate.file, publishedPath: published.file, repoRoot,
        timelineBaselineRoot: path.resolve(options['timeline-baseline-root']),
        timelineBaselinePath: options['timeline-baseline'] ? loadShareData(options['timeline-baseline']).file : undefined,
        timelineFixturesRoot: options['timeline-fixtures-root'] ? path.resolve(options['timeline-fixtures-root']) : repoRoot });
    }),
  ]);
  const timelineIssues = options.rehearsal && !legacyTimelines.executionFailed
    ? legacyTimelines.structuralIssues ?? legacyTimelines.issues : legacyTimelines.issues;
  const weaponTypes = { checked: Object.keys(candidate.archive.storage.local[weaponLibrary] ?? {}).length,
    issues: auditWeaponTypes(candidate.operators, candidate.archive.storage.local[weaponLibrary] ?? {}) };
  const passed = Boolean((comparison.identical || options.rehearsal) && weaponTypes.checked && !weaponTypes.issues.length && !operatorValues.issues.length && !legacyMcp.issues.length
    && legacyTimelines.checked === 28 && !timelineIssues.length);
  const report = { mode: options.rehearsal ? 'rehearsal' : 'release', passed, comparison, operatorValues, legacyMcp, legacyTimelines, weaponTypes };
  if (options.report) {
    const output = path.resolve(options.report);
    const existing = fs.existsSync(output) ? fs.realpathSync(output) : output;
    if (existing === candidate.file || existing === published.file) throw new Error('审计报告路径不能覆盖待比对数据');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
  }
  console.log(JSON.stringify({ mode: report.mode, passed, sourceVersion: operatorValues.version,
    comparison: { identical: comparison.identical, kind: comparison.kind, firstDifferentOffset: comparison.firstDifferentOffset,
      differences: comparison.differences.length,
      candidateSha256: comparison.candidate.sha256, publishedSha256: comparison.published.sha256 },
    operatorValues: { ...operatorValues.counts, issues: operatorValues.issues },
    weaponTypes,
    legacyMcp: { checked: legacyMcp.checked, compatibilityProjections: legacyMcp.compatibilityProjections, issues: legacyMcp.issues },
    legacyTimelines: { checked: legacyTimelines.checked, issues: legacyTimelines.issues },
  }, null, 2));
  if (!passed) process.exitCode = 1;
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
