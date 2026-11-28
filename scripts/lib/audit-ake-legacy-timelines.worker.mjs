import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [inputPath] = process.argv.slice(2);
const input = JSON.parse(await readFile(inputPath, 'utf8'));
const { root, resourcePath } = input;
const require = createRequire(path.join(root, 'package.json'));
const vitePath = require.resolve('vite');
const { createServer } = await import(pathToFileURL(vitePath).href);
const resource = JSON.parse(await readFile(resourcePath, 'utf8'));
const localStorage = resource.storage?.local;
const library = localStorage?.['def.operator-editor.library.v1'];
if (!library || Array.isArray(library)) throw new Error('结算资料缺少干员库');

const memory = new Map();
const storage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, value),
  removeItem: (key) => memory.delete(key),
};
globalThis.window = {
  sessionStorage: storage,
  localStorage: storage,
  location: { origin: 'http://localhost' },
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {},
};

const vite = await createServer({
  root,
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
  logLevel: 'error',
});

globalThis.fetch = async () => {
  throw new Error('旧排轴审计只使用本地代码、资料和存档');
};

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function collectFixtures(published, archives, readCurrentPayload) {
  const samples = [];
  const seen = new Map();
  function add(record, source, formal, capturedSession) {
    const label = record.label ?? record.name ?? record.archiveId;
    if (!label || !record.payload) throw new Error(`缺少排轴标题或内容：${source}`);
    // The original checks retained all published copies and de-duplicated only the tracked snapshots.
    const fingerprint = sha256(capturedSession ?? record.payload);
    const duplicate = seen.get(fingerprint);
    if (!formal && duplicate) {
      duplicate.duplicates.push(`${source} / ${label}`);
      return;
    }
    const fixture = { label, source, fingerprint, duplicates: [], payload: record.payload };
    samples.push(fixture);
    seen.set(fingerprint, fixture);
  }

  const publishedRows = published.timelineArchives;
  if (!Array.isArray(publishedRows)) throw new Error('正式基线资料缺少 timelineArchives');
  for (const archive of publishedRows) add(archive, '正式包', true);

  const sensitive = new Set([
    'yifeng', 'tifeng', 'langwei', 'huguang', 'etela', 'alieshi',
    'kaqier', 'luoxi', 'zhishi-jue', 'yizhi-jue', 'kamiao',
  ]);
  for (const [id, operator] of Object.entries(library)) {
    if (/伊冯|提弗洛斯|狼卫|弧光|埃特拉|阿列什|卡契尔|洛茜|诀|卡缪/.test(operator.name)) sensitive.add(id);
  }
  for (const { source, archive } of archives) {
    const rows = [
      ...(archive.timelineArchives ?? []),
      ...(archive.storage?.local?.['def.timeline.snapshot-archive.v1']?.snapshots ?? []),
    ].map((record) => ({ record }));
    const capturedSession = archive.storage?.session;
    if (capturedSession?.['def.timeline.data.v1']) {
      memory.clear();
      for (const [key, value] of Object.entries(capturedSession)) {
        storage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
      const payload = readCurrentPayload();
      if (payload) rows.push({ record: { label: '当前排轴', payload }, capturedSession });
    }
    for (const { record, capturedSession: sessionSnapshot } of rows) {
      const selected = record.payload?.selectedCharacters ?? [];
      if (selected.some((character) => sensitive.has(typeof character === 'string' ? character : character.id))) {
        add(record, source, false, sessionSnapshot);
      }
    }
  }
  return samples;
}

function attachExtraHit(payload, button, operatorId, attackOrder, stacks) {
  const operator = library[operatorId];
  const entry = Object.entries(operator.buffs.skill.effects)
    .find(([, effect]) => effect.extraHitConfig?.attackOrder === attackOrder);
  if (!entry) throw new Error(`${operatorId} 缺少算例所需的 ${attackOrder} Buff`);
  const [key, effect] = entry;
  const id = `audit-${key}`;
  const buff = {
    ...effect, id, source: operator.name, sourceName: operator.name, displayName: effect.name,
    refCount: 1, ownerCharacterId: operatorId, ownerBuffDomain: 'operator', ownerBuffGroup: 'skill',
  };
  payload.allBuffList.push(buff);
  button.selectedBuff.push(id);
  button.panelConfig.selectedBuff = [...button.selectedBuff];
  button.buffStackCounts = { ...button.buffStackCounts, [id]: stacks };
  return id;
}

function buildExamples(original, replay) {
  const splitUltimate = Object.values(library.tifeng?.buffs?.skill?.effects ?? {})
    .some((effect) => effect.extraHitConfig?.attackOrder === 'rain');
  const examples = [];
  const run = (id, title, payload) => examples.push({ id, title, ...replay(payload, title, true) });
  run('tifeng-original', '提丰·原档', structuredClone(original));

  if (splitUltimate) {
    const payload = structuredClone(original);
    const sourceButtons = Object.values(payload.skillButtonTable);
    const attack = sourceButtons.find((button) => button.characterId === 'tifeng' && button.runtimeSkillId === 'skill-A-2');
    const ultimate = sourceButtons.find((button) => button.characterId === 'tifeng' && button.runtimeSkillId === 'skill-Q-1');
    if (!attack || !ultimate) throw new Error('提丰旧档缺少五次空射或终结技');
    for (const key of ['nodeIndex', 'nodeNumber', 'position']) {
      [attack[key], ultimate[key]] = [ultimate[key], attack[key]];
    }
    for (const line of payload.timelineData.staffLines) {
      for (const button of line.buttons) {
        if (button.id !== attack.id && button.id !== ultimate.id) continue;
        const source = payload.skillButtonTable[button.id];
        Object.assign(button, { nodeIndex: source.nodeIndex, nodeNumber: source.nodeNumber, position: source.position });
      }
    }
    run('tifeng-reordered', '提丰·交换开技及五次空射', payload);
    const rain = attachExtraHit(payload, attack, 'tifeng', 'rain', 4);
    const finalRain = attachExtraHit(payload, attack, 'tifeng', 'finalRain', 1);
    run('tifeng-rain', '提丰·开技后挂四次普通箭雨与一次强化箭雨', payload);
    const fragile = payload.allBuffList.find((buff) => buff.type === 'natureFragile' && attack.selectedBuff.includes(buff.id));
    if (fragile?.value !== 0.24) throw new Error('提丰旧档中的 24% 自然易伤与原算例不同');
    const existingDisabled = attack.panelConfig.manualDisabledBuffIdsBySegmentKey ?? {};
    attack.panelConfig.manualDisabledBuffIdsBySegmentKey = {
      ...existingDisabled,
      ['buff-extra-hit-' + rain]: [fragile.id],
      ['buff-extra-hit-' + finalRain]: [fragile.id],
    };
    run('tifeng-rain-without-fragile', '提丰·只对五段箭雨关闭原有 24% 自然易伤', payload);
  }

  const neutral = structuredClone(original);
  neutral.selectedCharacters = ['yifeng'];
  neutral.allBuffList = [];
  neutral.characterInputMap = {};
  neutral.characterComputedMap = {};
  neutral.characterDisplayCacheMap = {};
  neutral.operatorConfigPageCache = {};
  const source = Object.values(neutral.skillButtonTable).find((button) => button.runtimeSkillId === 'skill-Q-1');
  if (!source) throw new Error('伊冯算例缺少可复用的旧终结技节点');
  const keys = splitUltimate ? ['skill-Q-1', 'skill-A-4', 'skill-A-5'] : ['skill-Q-1'];
  const actions = keys.map((key, index) => {
    const skill = library.yifeng?.skills?.[key];
    if (!skill) throw new Error(`伊冯算例缺少 ${key}`);
    return {
      ...source, id: `yv-${index}`, characterId: 'yifeng', characterName: '伊冯',
      skillType: key.split('-')[1], runtimeSkillId: key, skillDisplayName: skill.displayName, customHits: undefined,
      nodeIndex: index, nodeNumber: index + 1, staffIndex: 0, lineIndex: 0, selectedBuff: [], buffStackCounts: {},
      resistanceConfig: {}, anomalyConfig: {}, panelConfig: { selectedBuff: [] },
      runtimeSnapshot: { atk: 1000, critRate: 0, critDmg: 0.5 },
    };
  });
  neutral.skillButtonTable = Object.fromEntries(actions.map((button) => [button.id, button]));
  neutral.timelineData.staffLines = [{
    ...neutral.timelineData.staffLines[0], staffIndex: 0, characterName: '伊冯',
    buttons: actions, occupiedNodes: actions.map((button) => button.nodeIndex),
  }];
  if (splitUltimate) attachExtraHit(neutral, actions[2], 'yifeng', 'frozenFinisher', 1);
  run('yifeng-neutral', '伊冯·M3 中性面板', neutral);
  return examples;
}

try {
  const load = (name) => vite.ssrLoadModule(`/src/${name}.ts`);
  const { persistentLocalStorage } = await load('platform/storage/persistentStorage');
  const { normalizeCompatibleTimelinePayload } = await load('platform/timeline/timelinePayloadCompatibility');
  const { setRuntimeOperatorTemplateMap } = await load('utils/storage');
  const { buildRuntimeOperatorTemplateFromDraft } = await load('core/services/operatorTemplateAdapter');
  const { buildDamageReportSnapshot } = await load('core/services/damageReportService');
  const { applyTimelineSnapshotPayload, getCurrentTimelineSnapshotPayload } = await load('utils/timelineSnapshotStorage');
  for (const [key, value] of Object.entries(localStorage)) persistentLocalStorage.setItem(key, JSON.stringify(value));

  const fixtures = input.archives
    ? collectFixtures(JSON.parse(await readFile(input.publishedPath, 'utf8')), input.archives, getCurrentTimelineSnapshotPayload)
    : JSON.parse(await readFile(input.fixturesPath, 'utf8'));
  if (input.archives) await writeFile(input.fixturesPath, JSON.stringify(fixtures));

  function replay(archive, sourceLabel, includeHits = false) {
    memory.clear();
    const { payload } = normalizeCompatibleTimelinePayload(archive);
    applyTimelineSnapshotPayload(payload);
    const templates = Object.fromEntries(payload.selectedCharacters.flatMap((id) => {
      const operator = library[id];
      return operator ? [[id, buildRuntimeOperatorTemplateFromDraft(structuredClone(operator))]] : [];
    }));
    setRuntimeOperatorTemplateMap(templates);
    const snapshot = buildDamageReportSnapshot();
    const rawCount = Object.keys(payload.skillButtonTable).length;
    if (!Number.isFinite(snapshot.totalExpected) || (snapshot.buttonCount === 0 && rawCount > 0)) {
      throw new Error(`排轴复算失败：${sourceLabel}（原有 ${rawCount} 个动作）`);
    }
    return {
      actions: snapshot.buttonCount,
      rawActions: rawCount,
      expected: snapshot.totalExpected,
      buttons: snapshot.buttons.map((button) => ({
        id: button.id, operator: button.characterName, label: button.skillName, expected: button.expected,
        ...(includeHits ? { hits: button.hits.map((hit) => ({ label: hit.title, expected: hit.expected })) } : {}),
      })),
    };
  }

  const replays = fixtures.map(({ source, label, fingerprint, duplicates, payload }) => ({
    source, label, fingerprint, duplicates, ...replay(payload, `${source} / ${label}`),
  }));
  const tifeng = fixtures.find(({ source, label }) => source === '正式包' && label === '提丰');
  if (!tifeng) throw new Error('正式包没有《提丰》算例基线');
  const examples = buildExamples(tifeng.payload, replay);
  await writeFile(input.outputPath, JSON.stringify({ replays, examples }));
} finally {
  await vite.close();
}
