import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, openSync } from 'node:fs';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { unzipSync } from 'fflate';
import { buildAiTimelineRoutes } from '../server/ai-timeline-reference-server.mjs';
import { readStaticReference, reconcileRelease } from './lib/pipeline-reconcile.mjs';
import { readAkeJson } from './lib/audit-ake-operator-values.mjs';
import { typhoeaArrowfield } from './lib/ake-typhoea-multiplier-corrections.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const docs = path.join(root, 'docs/agents/workbench-computer-use');
const manifestHref = '/api/ai/v1/manifest.json';
const versionPattern = /^\d{8}\.\d{6}\.[a-f0-9]{12}$/;
const stageNames = ['01-import', '02-reference', '03-reconcile', '04-package', '05-code'];
const stageLabels = ['导包审计', '资料审计', '段间对账与攻略检查', '打包校验', '代码检查'];
const statusLabels = { pending: '待执行', running: '执行中', passed: '通过', failed: '失败', skipped: '未执行' };
const json = bytes => JSON.parse(Buffer.from(bytes).toString('utf8').replace(/^\uFEFF/, ''));
const readJson = async file => json(await readFile(file));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const writeJson = (file, value) => writeFile(file, JSON.stringify(value, null, 2) + '\n');

const { values } = parseArgs({ options: {
  candidate: { type: 'string' }, bundle: { type: 'string' }, public: { type: 'string' },
  ake: { type: 'string' }, execution: { type: 'string' }, published: { type: 'string' }, changes: { type: 'string' },
  'public-pages': { type: 'string' }, 'timeline-baseline-root': { type: 'string' }, 'timeline-baseline': { type: 'string' },
  'timeline-fixtures-root': { type: 'string' }, reference: { type: 'string' }, guides: { type: 'string' },
  'audit-root': { type: 'string' }, help: { type: 'boolean', short: 'h' },
} });
const optional = (key) => values[key] ? [`--${key}`, path.resolve(values[key])] : [];

function launch(command, args, log) {
  const fd = openSync(log, 'w');
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['ignore', fd, fd], windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve() : reject(new Error(`退出码 ${code ?? signal}`)));
  }).finally(() => closeSync(fd));
}

async function readCandidate() {
  const input = values.candidate;
  const asVersion = versionPattern.test(input);
  const isZip = /\.zip$/i.test(input);
  const bundle = path.resolve(values.bundle ?? (isZip ? input : asVersion ? path.join(root, '..', 'releases', `${input}.zip`) : ''));
  if (!isZip && !asVersion && !values.bundle) throw new Error('旧资料 JSON 或物化目录需要 --bundle <发布 ZIP>');
  const files = unzipSync(new Uint8Array(await readFile(bundle)), { filter: file => file.name === 'resource-release-manifest.json' || file.name === 'data/default-local-data.json' });
  const manifest = json(files['resource-release-manifest.json']);
  const version = manifest.releaseVersion;
  if (!versionPattern.test(version) || (asVersion && version !== input)) throw new Error('候选发布版本格式无效或与 ZIP 不一致');
  let bytes = Buffer.from(files[manifest.data.file.path]);
  let materialized;
  if (!isZip && !asVersion) {
    if ((await stat(input)).isDirectory()) materialized = path.resolve(input);
    const source = materialized ? path.join(materialized, 'data/default-local-data.json') : input;
    bytes = await readFile(source);
  }
  return { bundle, manifest, version, bytes, archive: json(bytes), materialized };
}

async function main() {
  if (values.help) {
    console.log(`npm run pipeline:audit -- --candidate <发布 ZIP|资源版本|资料 JSON|物化目录>
  --ake <原表目录> --published <当前正式资料 JSON 或物化目录>
  --changes <导入 changes.json，含 pipelineApproval 核准差异>
  --timeline-baseline-root <正式结算代码 checkout>
  [--bundle <发布 ZIP>] [--public <候选物化目录>] [--execution <机制执行数据>]
  [--reference <正式构建的 api/ai/v1 目录>] [--guides <攻略配对 JSON>]
  [--public-pages <游戏展示页快照>] [--timeline-baseline <旧排轴基线资料>]
  [--timeline-fixtures-root <旧排轴样本仓库>] [--audit-root <仓库外审计目录>]
攻略配对 JSON 为 [{"xlsx":"轴表.xlsx","srt":"口播.srt"}]，路径相对清单。
核准差异包含 candidateSha256、publishedSha256、dataDifferences、timelineDifferences，均与导包审计报告逐项核对。
有 --guides 时由 Python 3 读取 xlsx 与 SRT 结构。`);
    return;
  }
  if (!/^24\./.test(process.versions.node)) throw new Error('总审计使用 Node 24。');
  for (const key of ['candidate', 'ake', 'published', 'changes', 'timeline-baseline-root']) {
    if (!values[key]) throw new Error(`缺少 --${key}，可用 --help 查看示例。`);
  }
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error('请通过 npm run pipeline:audit 运行。');
  const candidate = await readCandidate();
  const auditRoot = path.resolve(values['audit-root'] ?? path.join(root, '..', 'releases', 'audit'));
  await mkdir(auditRoot, { recursive: true });
  const canonical = await realpath(auditRoot);
  const relative = path.relative(await realpath(root), canonical);
  if (!relative || !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)) {
    throw new Error('总审计报告须保存在仓库外。');
  }
  const directory = path.join(canonical, candidate.version, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
  await mkdir(directory, { recursive: true });
  const report = { version: candidate.version, dataSha256: sha(candidate.bytes), ok: false,
    stages: stageNames.map(name => ({ name, status: 'pending', commands: [], files: [] })) };
  const reportPath = path.join(directory, 'report.json');
  const summaryPath = path.join(directory, 'report.md');
  const save = async () => {
    const table = report.stages.map((row, i) => [stageLabels[i], statusLabels[row.status],
      row.durationMs === undefined ? '—' : `${row.durationMs} ms`,
      row.files.map(file => `[${file}](${file})`).join(' · ') || '—',
    ]);
    const firstFailure = report.stages.find(row => row.status === 'failed');
    const content = [`# ${candidate.version} 总审计`, '',
      firstFailure ? `停止于 ${stageLabels[stageNames.indexOf(firstFailure.name)]}。${firstFailure.failure}` : report.ok ? '所有阶段已完成。' : '审计进行中。',
      '', '| 阶段 | 结果 | 耗时 | 原始输出 |', '| --- | --- | ---: | --- |',
      ...table.map(cells => `| ${cells.join(' | ')} |`), '', '[机器可读报告](report.json)', '',
    ].join('\n');
    await Promise.all([writeJson(reportPath, report), writeFile(summaryPath, content)]);
  };
  console.log(`总审计报告 ${reportPath}`);
  const stage = async (label, task) => {
    const started = performance.now();
    const row = report.stages.find(item => item.name === label);
    row.status = 'running';
    await save();
    console.log(`开始 ${label}`);
    const command = async (script, args = [], log = `${label}.log`, executable = process.execPath) => {
      row.files.push(log);
      row.commands.push([executable, ...(Array.isArray(script) ? script : [script]), ...args]);
      await launch(executable, [...(Array.isArray(script) ? script : [script]), ...args], path.join(directory, log));
    };
    try {
      await task({ row, command, npmRun: (script, args, log) => command([npm, 'run', script, ...(args?.length ? ['--', ...args] : [])], [], log) });
      row.status = 'passed';
    } catch (error) {
      row.status = 'failed';
      row.failure = error.message;
      report.stages.filter(item => item.status === 'pending').forEach(item => { item.status = 'skipped'; });
      throw error;
    } finally {
      row.durationMs = Math.round(performance.now() - started);
      await save();
    }
  };

  const publicInput = path.join(directory, 'reference-input');
  const catalog = path.join(publicInput, 'data', 'default-local-data.json');
  await mkdir(path.dirname(catalog), { recursive: true });
  await mkdir(path.join(publicInput, 'resources'), { recursive: true });
  await writeFile(catalog, candidate.bytes);
  await writeJson(path.join(publicInput, 'resources', 'stable.json'), { releaseVersion: candidate.version });
  let generated;

  await stage('01-import', async ({ npmRun, row }) => {
    const detail = path.join(directory, '01-import.json');
    row.files.push(path.basename(detail));
    try {
      await npmRun('data:ake-audit', [...optional('ake'), ...optional('execution'), '--candidate', catalog, ...optional('published'), ...optional('changes'),
        ...optional('timeline-baseline-root'), ...optional('timeline-baseline'), ...optional('timeline-fixtures-root'),
        ...optional('public-pages'), '--approved-release', '--report', detail]);
    } catch (error) {
      const output = await readJson(detail).catch(() => null);
      if (output) row.issues = { approval: output.approvalIssues, operators: output.operatorValues.issues, scenarios: output.legacyTimelines.issues, mcp: output.legacyMcp.issues };
      throw error;
    }
  });
  await stage('02-reference', async ({ npmRun, row }) => {
    await npmRun('check:effect-knowledge', [...optional('ake'), ...optional('execution'), '--catalog', catalog]);
    row.commands.push(['buildAiTimelineRoutes', publicInput]);
    generated = await buildAiTimelineRoutes(publicInput);
    await writeJson(path.join(directory, '02-generated-index.json'), generated.get(manifestHref));
    row.files.push('02-generated-index.json');
  });
  await stage('03-reconcile', async ({ row, command }) => {
    row.commands.push(['reconcileRelease', values.reference ?? 'generated']);
    const published = values.reference ? await readStaticReference(path.resolve(values.reference)) : generated;
    const akeTable = name => readAkeJson(path.join(values.ake, name + '.json'));
    const equipment = akeTable('EquipTable');
    const items = akeTable('ItemTable');
    const translations = akeTable('I18nTextTable_CN');
    const equipmentSources = new Map(Object.entries(equipment).map(([id, source]) => {
      const name = items[id].name;
      return [translations[name.id] || name.text, source];
    }));
    const comparison = await reconcileRelease({ version: candidate.version, archive: candidate.archive, published, generated, docs,
      equipmentSources, skillPatches: akeTable('SkillPatchTable'),
      arrowfieldExecution: values.execution && readAkeJson(path.join(values.execution, 'SkillData', `${typhoeaArrowfield.execution}.json`)) });
    await writeJson(path.join(directory, '03-reconcile.json'), comparison);
    row.files.push('03-reconcile.json');
    row.issues = comparison.issues;
    row.guides = [];
    if (values.guides) {
      const guideFile = path.resolve(values.guides);
      const guidePairs = await readJson(guideFile);
      if (!Array.isArray(guidePairs) || !guidePairs.length) throw new Error('攻略清单应包含至少一对 xlsx 和 srt');
      for (const [i, pair] of guidePairs.entries()) {
        if (!pair || typeof pair.xlsx !== 'string' || typeof pair.srt !== 'string' || !/\.xlsx$/i.test(pair.xlsx) || !/\.srt$/i.test(pair.srt)) {
          throw new Error(`攻略第 ${i + 1} 项缺少 xlsx 或 srt`);
        }
        const guideArgs = [path.resolve(path.dirname(guideFile), pair.xlsx), path.resolve(path.dirname(guideFile), pair.srt), catalog];
        const file = `03-guide-${i + 1}.json`;
        let processFailure;
        try {
          await command(['-X', 'utf8', 'scripts/lib/audit-axis-guide.py'], guideArgs, file, process.platform === 'win32' ? 'python' : 'python3');
        } catch (error) { processFailure = error; }
        const detail = await readJson(path.join(directory, file)).catch(() => ({ issues: [processFailure?.message ?? '攻略报告不可读取'], warnings: [] }));
        row.guides.push({ path: pair.xlsx, issues: detail.issues, warnings: detail.warnings });
      }
    }
    if (!comparison.ok || row.guides.some(guide => guide.issues.length)) throw new Error('段间对账或攻略格式存在差异');
  });
  await stage('04-package', async ({ npmRun, row }) => {
    await npmRun('resource:verify', [candidate.bundle], '04-verify.log');
    if (candidate.manifest.data.file.sha256 !== sha(candidate.bytes)) throw new Error('审计使用的候选资料与所选 ZIP 字节不符');
    const suppliedFolder = values.public ? path.resolve(values.public) : candidate.materialized;
    const folder = suppliedFolder ?? path.join(directory, 'materialized');
    if (!suppliedFolder) await npmRun('resource:materialize', ['--bundle', candidate.bundle, '--public', folder], '04-materialize.log');
    await npmRun('resource:web-check', ['--public', folder], '04-web-check.log');
    const stable = await readJson(path.join(folder, 'resources', 'stable.json'));
    const delivery = await readJson(path.join(folder, stable.releaseManifest.path));
    const stamp = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(candidate.manifest.generatedAt)).map(({ type, value }) => [type, value]));
    if (stable.releaseVersion !== candidate.version || !candidate.version.startsWith(`${stamp.year}${stamp.month}${stamp.day}.${stamp.hour}${stamp.minute}${stamp.second}.`)
        || !candidate.version.endsWith(candidate.manifest.rootSha256.slice(0, 12))
        || delivery.rootSha256 !== candidate.manifest.rootSha256
        || delivery.images.archive.sha256 !== candidate.manifest.images.archive.sha256
        || sha(await readFile(path.join(folder, 'data', 'default-local-data.json'))) !== sha(candidate.bytes)) {
      throw new Error('物化版本、北京时间戳、内容哈希或候选资料不一致');
    }
    row.version = candidate.version;
  });
  await stage('05-code', ({ npmRun }) => npmRun('check'));
  report.ok = true;
  await save();
  console.log(`总审计通过 ${reportPath}`);
}

await main().catch(error => { console.error(error.message); process.exitCode = 1; });
