import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_LEGACY_TIMELINES = 28;
const workerPath = fileURLToPath(new URL('./audit-ake-legacy-timelines.worker.mjs', import.meta.url));

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function readRepositoryFixtures(root) {
  // Read HEAD objects, so local or ignored ShareData backups never enter the audit.
  const files = git(root, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', 'data/sharedata'])
    .split('\0')
    .filter((name) => /^data\/sharedata\/[^/]+\.json$/.test(name));
  if (!files.length) throw new Error('找不到仓库跟踪的 data/sharedata 旧档案');
  return files.map((file) => ({
    source: path.posix.basename(file),
    archive: JSON.parse(git(root, ['show', 'HEAD:' + file])),
  }));
}

async function runWorker(directory, type, config) {
  const inputPath = path.join(directory, `${type}-input.json`);
  const outputPath = path.join(directory, `${type}-results.json`);
  await writeFile(inputPath, JSON.stringify({ ...config, outputPath }));
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [workerPath, inputPath], {
      cwd: config.root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let diagnostic = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => { diagnostic = (diagnostic + chunk).slice(-16_000); });
    }
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${type} 结算进程失败（${signal ?? code}）\n${diagnostic.trim()}`));
    });
  });
  return JSON.parse(await readFile(outputPath, 'utf8'));
}

function changedButtons(baseline, candidate) {
  const after = new Map(candidate.map((button) => [button.id, button]));
  const changed = [];
  for (const before of baseline) {
    const current = after.get(before.id);
    if (!current || !Object.is(before.expected, current.expected)) {
      changed.push({
        id: before.id,
        operator: current?.operator ?? before.operator,
        label: current?.label ?? before.label,
        baseline: before.expected,
        candidate: current?.expected ?? null,
      });
    }
    after.delete(before.id);
  }
  for (const current of after.values()) {
    changed.push({
      id: current.id,
      operator: current.operator,
      label: current.label,
      baseline: null,
      candidate: current.expected,
    });
  }
  return changed;
}

function compareRows(baseline, candidate) {
  return {
    baseline: baseline.expected,
    candidate: candidate.expected,
    delta: candidate.expected - baseline.expected,
    baselineActions: baseline.actions,
    candidateActions: candidate.actions,
    baselineRawActions: baseline.rawActions,
    candidateRawActions: candidate.rawActions,
    difference: !Object.is(baseline.expected, candidate.expected)
      || baseline.actions !== candidate.actions || baseline.rawActions !== candidate.rawActions,
    changedButtons: changedButtons(baseline.buttons, candidate.buttons),
  };
}

async function sha256File(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

async function describeReplayInput(root, data) {
  return {
    commit: git(root, ['rev-parse', 'HEAD']).trim(),
    hasLocalSourceChanges: Boolean(git(root, ['status', '--porcelain', '--', 'src']).trim()),
    sha256: await sha256File(data),
  };
}

export async function auditLegacyTimelines({
  candidatePath, publishedPath, repoRoot, timelineBaselineRoot, timelineBaselinePath,
  timelineFixturesRoot = repoRoot,
}) {
  if (!candidatePath || !publishedPath || !repoRoot || !timelineBaselineRoot) {
    throw new Error('旧排轴审计需要候选/正式资料、候选代码根目录和独立基线代码根目录（--timeline-baseline-root）');
  }
  const published = path.resolve(publishedPath);
  const candidateData = path.resolve(candidatePath);
  const baselineData = path.resolve(timelineBaselinePath ?? publishedPath);
  const candidateRoot = path.resolve(repoRoot);
  const baselineRoot = path.resolve(timelineBaselineRoot);
  const fixturesRoot = path.resolve(timelineFixturesRoot);
  const archives = readRepositoryFixtures(fixturesRoot);
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'ake-legacy-timeline-audit-'));
  try {
    const fixturesPath = path.join(scratch, 'fixtures.json');
    const baseline = await runWorker(scratch, 'baseline', {
      root: baselineRoot, resourcePath: baselineData, publishedPath: published, fixturesPath, archives,
    });
    const candidate = await runWorker(scratch, 'candidate', {
      root: candidateRoot, resourcePath: candidateData, fixturesPath,
    });

    const checked = baseline.replays.length;
    const issues = [];
    const structuralIssues = [];
    if (checked !== EXPECTED_LEGACY_TIMELINES) {
      structuralIssues.push(`旧排轴共 ${checked} 份，应为 ${EXPECTED_LEGACY_TIMELINES} 份`);
    }
    if (checked !== candidate.replays.length) throw new Error('基线与候选的读取样本数量不同');
    const comparisons = baseline.replays.map((before, index) => {
      const after = candidate.replays[index];
      if (before.fingerprint !== after.fingerprint || before.source !== after.source || before.label !== after.label) {
        throw new Error(`结算时样本身份不一致：${index + 1} / ${before.label}`);
      }
      const comparison = {
        sample: index + 1, source: before.source, label: before.label, fingerprint: before.fingerprint,
        duplicates: before.duplicates, ...compareRows(before, after),
      };
      if (comparison.difference) {
        const message = `旧排轴 #${comparison.sample} ${comparison.source} / ${comparison.label}：${comparison.baseline} → ${comparison.candidate}，动作 ${comparison.baselineActions} → ${comparison.candidateActions}`;
        if (comparison.baselineRawActions !== comparison.candidateRawActions
          || comparison.baselineActions !== comparison.candidateActions) structuralIssues.push(message);
        else issues.push(message);
      }
      return comparison;
    });

    const beforeExamples = new Map(baseline.examples.map((entry) => [entry.id, entry]));
    const afterExamples = new Map(candidate.examples.map((entry) => [entry.id, entry]));
    const examples = [...new Set([...beforeExamples.keys(), ...afterExamples.keys()])].map((id) => {
      const before = beforeExamples.get(id);
      const after = afterExamples.get(id);
      if (!before || !after) {
        issues.push(`两版算例不齐：${before?.title ?? after?.title}`);
        return { id, title: before?.title ?? after?.title, baseline: before?.expected ?? null, candidate: after?.expected ?? null, difference: true };
      }
      const comparison = compareRows(before, after);
      const hitDifference = JSON.stringify(before.buttons.map(({ id, hits }) => [id, hits.map(({ expected }) => expected)]))
        !== JSON.stringify(after.buttons.map(({ id, hits }) => [id, hits.map(({ expected }) => expected)]));
      if (comparison.difference || hitDifference) {
        issues.push(`算例 ${before.title}：${before.expected} → ${after.expected}，逐击变化 ${hitDifference ? '有' : '无'}`);
      }
      return { id, title: before.title, ...comparison, hitDifference, difference: comparison.difference || hitDifference,
        baselineHits: before.buttons, candidateHits: after.buttons };
    });

    return {
      checked,
      expected: EXPECTED_LEGACY_TIMELINES,
      issues: [...structuralIssues, ...issues],
      structuralIssues,
      comparisons,
      examples,
      fixtureCommit: git(fixturesRoot, ['rev-parse', 'HEAD']).trim(),
      fixtureFiles: archives.map(({ source }) => source),
      baseline: await describeReplayInput(baselineRoot, baselineData),
      candidate: await describeReplayInput(candidateRoot, candidateData),
      publishedSha256: await sha256File(published),
    };
  } finally {
    const temporaryFiles = ['fixtures.json', 'baseline-input.json', 'baseline-results.json', 'candidate-input.json', 'candidate-results.json'];
    await Promise.all(temporaryFiles.map((file) => rm(path.join(scratch, file), { force: true })));
    await rmdir(scratch);
  }
}

export async function writeTimelineAuditJson(file, report) {
  const target = path.resolve(file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
