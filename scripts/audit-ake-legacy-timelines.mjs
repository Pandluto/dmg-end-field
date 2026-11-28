import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { auditLegacyTimelines, writeTimelineAuditJson } from './lib/audit-ake-legacy-timelines.mjs';

try {
  const { values } = parseArgs({
    options: {
      published: { type: 'string' },
      candidate: { type: 'string' },
      'repo-root': { type: 'string' },
      'timeline-baseline-root': { type: 'string' },
      'timeline-baseline': { type: 'string' },
      'timeline-fixtures-root': { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log('用法：node scripts/audit-ake-legacy-timelines.mjs --published <正式ShareData> --candidate <候选ShareData> --timeline-baseline-root <基线代码目录> [--repo-root <候选代码目录>] [--timeline-baseline <独立基线ShareData>] [--timeline-fixtures-root <档案仓库>] [--out <报告.json>]');
  } else {
    const report = await auditLegacyTimelines({
      candidatePath: values.candidate,
      publishedPath: values.published,
      repoRoot: values['repo-root'] ?? path.dirname(fileURLToPath(new URL('.', import.meta.url))),
      timelineBaselineRoot: values['timeline-baseline-root'],
      timelineBaselinePath: values['timeline-baseline'],
      timelineFixturesRoot: values['timeline-fixtures-root'],
    });
    if (values.out) await writeTimelineAuditJson(values.out, report);
    for (const row of report.comparisons) {
      console.log(`[${row.sample}/${report.checked}] ${row.source} / ${row.label}：${row.baseline} → ${row.candidate}（差 ${row.delta}）`);
    }
    for (const row of report.examples) {
      console.log(`算例 ${row.title}：${row.baseline} → ${row.candidate}`);
    }
    console.log(`旧排轴 ${report.checked}/${report.expected} 份，差异 ${report.comparisons.filter((row) => row.difference).length} 份，算例 ${report.examples.length} 个`);
    for (const issue of report.issues) console.error(issue);
    if (report.issues.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
