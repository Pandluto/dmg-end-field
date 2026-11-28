import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'vite';

const historicalRef = '9374fbf^';
const historicalFiles = [
  'src/legacyFillCore/index.ts',
  'src/legacyFillCore/domains/operator.ts',
  'src/core/domain/buff.ts',
  'src/core/domain/buffMultiplier.ts',
  'src/core/domain/buffTypeRegistry.ts',
  'src/core/services/buffExtraHit.ts',
];
const compatibilityDirectoryPrefix = 'dmg-ake-mcp-';

function readHistoricalSource(repoRoot, filename) {
  try {
    return execFileSync('git', ['show', `${historicalRef}:${filename}`], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error(`无法读取历史 MCP 参考 ${historicalRef}:${filename}。请使用含该提交历史的仓库。`);
  }
}

function stageHistoricalSources(repoRoot, stage) {
  for (const file of historicalFiles) {
    const destination = path.join(stage, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, readHistoricalSource(repoRoot, file));
  }
}

function openLoader(root, cacheDir) {
  return createServer({ root, cacheDir, configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true }, logLevel: 'error' });
}

function checkOperator(raw, validateHistorical, validateNativeExtraHit) {
  const projected = structuredClone(raw);
  const extensions = [];
  const expectedHistoricalErrors = [];
  const nativeErrors = [];
  for (const [group, record] of Object.entries(projected.buffs ?? {})) {
    for (const [key, effect] of Object.entries(record?.effects ?? {})) {
      if (effect?.effectKind !== 'extraHit') continue;
      const field = `buffs.${group}.effects.${key}`;
      const configErrors = [];
      validateNativeExtraHit(effect.extraHitConfig, `${field}.extraHitConfig`, configErrors);
      nativeErrors.push(...configErrors);
      const { trigger } = effect.extraHitConfig ?? {};
      if (effect.category === 'condition') {
        expectedHistoricalErrors.push(`${field}.category must be passive or countable for extraHit`);
        extensions.push({ field: `${field}.category`, native: 'condition', historical: 'passive' });
        effect.category = 'passive';
      }
      if (typeof trigger === 'string' && trigger !== 'physicalAbnormal' && !configErrors.length) {
        expectedHistoricalErrors.push(`${field}.extraHitConfig.trigger must be physicalAbnormal`);
        extensions.push({ field: `${field}.extraHitConfig.trigger`, native: trigger, historical: 'physicalAbnormal' });
        effect.extraHitConfig.trigger = 'physicalAbnormal';
      }
    }
  }
  const rawErrors = validateHistorical(raw).errors;
  const projectedErrors = validateHistorical(projected).errors;
  const historicalExtensionsMatch = isDeepStrictEqual([...rawErrors].sort(), expectedHistoricalErrors.sort());
  return { id: raw.id, name: raw.name, extensions, rawErrors, projectedErrors, nativeErrors, historicalExtensionsMatch };
}

export async function auditLegacyMcp({ operators, repoRoot }) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), compatibilityDirectoryPrefix));
  let historical;
  let native;
  try {
    stageHistoricalSources(repoRoot, stage);
    historical = await openLoader(stage, path.join(stage, 'cache-historical'));
    native = await openLoader(repoRoot, path.join(stage, 'cache-native'));
    const [{ validateOperatorDraftShape }, { validateExtraHitConfig }] = await Promise.all([
      historical.ssrLoadModule('/src/legacyFillCore/domains/operator.ts'),
      native.ssrLoadModule('/src/core/services/buffExtraHit.ts'),
    ]);
    const statuses = Object.values(operators).map(raw => checkOperator(raw, validateOperatorDraftShape, validateExtraHitConfig));
    const issues = statuses.filter(status => status.nativeErrors.length || status.projectedErrors.length || !status.historicalExtensionsMatch);
    return { reference: historicalRef, checked: statuses.length, cleanHistorical: statuses.filter(status => !status.rawErrors.length).length,
      compatibilityProjections: statuses.reduce((count, status) => count + status.extensions.length, 0), issues, statuses };
  } finally {
    await Promise.allSettled([historical?.close(), native?.close()]);
    const resolved = fs.realpathSync(stage);
    if (path.dirname(resolved) === fs.realpathSync(os.tmpdir()) && path.basename(resolved).startsWith(compatibilityDirectoryPrefix)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  }
}
