import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMobileCatalog, versionMobileImageUrl } from './mobileCatalog';
import {
  createDefaultMobileOperatorConfig,
  createEmptyMobileDraft,
  normalizeMobileDraft,
} from './mobileDraft';
import { buildMobileRuntimeState, resolveMobileSkillTemplate } from './mobileRuntime';
import { INK_SETTLEMENT_SKILL, SUI_OPERATOR } from '../core/calculators/timelineMechanics';
import type { Character } from '../types';
import type { MobileTimelineAction } from './model';
import {
  mobileDraftToTimelinePayload,
  timelinePayloadToMobileDraft,
} from './tacticalShareInterop';
import { validateTimelinePayload } from '../agentKernel/timelineWorktree/validator';

function readFixture(relativePath: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../public/${relativePath}`, import.meta.url), 'utf8')) as unknown;
}

function readFixtureText(relativePath: string): string {
  return readFileSync(new URL(`../../public/${relativePath}`, import.meta.url), 'utf8');
}

const channel = readFixture('resources/stable.json') as {
  releaseManifest: { path: string };
};
const deployment = readFixture(channel.releaseManifest.path) as {
  delivery: { dataManifest: { path: string }; imageManifest: { path: string } };
};
const dataManifest = readFixture('web-data-manifest.json') as {
  version: string;
  summary: { operators: number; weapons: number };
};
const imageManifest = readFixture('web-image-manifest.json') as { version: string };
const dataEntry = (dataManifest as unknown as {
  files: Array<{ path: string; downloadPath?: string }>;
}).files[0];
const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const requests: string[] = [];

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: { location: { origin: 'https://mobile.example.test' } },
});

globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  requests.push(url);
  if (url.includes('resources/stable.json')) {
    return new Response(readFixtureText('resources/stable.json'), { status: 200 });
  }
  if (url.includes(channel.releaseManifest.path)) {
    return new Response(readFixtureText(channel.releaseManifest.path), { status: 200 });
  }
  if (url.includes(deployment.delivery.dataManifest.path)) {
    return new Response(readFixtureText(deployment.delivery.dataManifest.path), { status: 200 });
  }
  if (url.includes(deployment.delivery.imageManifest.path)) {
    return new Response(readFixtureText(deployment.delivery.imageManifest.path), { status: 200 });
  }
  if (url.includes(dataEntry.downloadPath || dataEntry.path)) {
    return new Response(readFixtureText(dataEntry.downloadPath || dataEntry.path), { status: 200 });
  }
  return new Response('not found', { status: 404 });
};

try {
  const catalog = await loadMobileCatalog();
  assert.equal(catalog.dataVersion, dataManifest.version);
  assert.equal(catalog.imageVersion, imageManifest.version);
  assert.equal(catalog.characters.length, dataManifest.summary.operators);
  assert.equal(Object.keys(catalog.weapons).length, dataManifest.summary.weapons);
  assert.ok(catalog.buffs.length > 0);
  assert.ok(catalog.characters.some((character) => character.sandboxSkills?.length));
  assert.ok(
    catalog.characters.some((character) => character.avatarUrl?.includes(`imageVersion=${encodeURIComponent(imageManifest.version)}`)),
  );
  for (const weaponName of ['曜夜的首演', '黄金时代']) {
    const weapon = Object.values(catalog.weapons).find((candidate) => candidate.name === weaponName);
    assert.ok(weapon?.imgUrl.includes(`/assets/images/img-operator/`));
    assert.ok(weapon?.imgUrl.includes(`imageVersion=${encodeURIComponent(imageManifest.version)}`));
  }
  assert.ok(requests.some((url) => /resources\/stable\.json.*channel=/.test(url)));
  assert.ok(requests.some((url) => url.includes(channel.releaseManifest.path)));
  assert.ok(requests.some((url) => /default-local-data\.json.*sha256=/.test(url)));
  assert.ok(requests.some((url) => url.includes(deployment.delivery.imageManifest.path)));
  assert.equal(
    versionMobileImageUrl('assets/images/example.png?size=small#preview', 'v2'),
    '/assets/images/example.png?size=small&imageVersion=v2#preview',
  );

  const character = catalog.characters.find((candidate) => (
    candidate.sandboxSkills?.some((skill) => skill.customHits?.length)
  ));
  const skill = character?.sandboxSkills?.find((candidate) => candidate.customHits?.length);
  assert.ok(character && skill);
  const draft = createEmptyMobileDraft();
  draft.selectedOperatorIds = [character.id];
  draft.activeOperatorId = character.id;
  draft.operatorConfigs[character.id] = createDefaultMobileOperatorConfig(character);
  draft.slots[0].action = {
    id: 'mobile-test-action',
    operatorId: character.id,
    skillType: skill.buttonType,
    runtimeSkillId: skill.id,
    skillName: skill.displayName,
    skillIconUrl: skill.iconUrl,
    buffs: [],
    buffStackCounts: {},
    buffStackCountsByHitKey: {},
    globallyDisabledBuffIds: [],
    disabledBuffIdsByHitKey: {},
    disabledHitKeys: [],
    targetResistance: {},
    anomalyStatuses: [],
    anomalyDamages: [],
    anomalyStateSnapshots: [],
  };
  const runtime = buildMobileRuntimeState(draft, catalog);
  assert.equal(runtime.report.slotCount, 1);
  assert.ok(Number.isFinite(runtime.report.totalExpected));
  assert.ok(runtime.slotCalculations[draft.slots[0].id]?.result.hits.length > 0);
  assert.ok(runtime.availableBuffs.some((buff) => buff.ownerCharacterId === character.id));

  draft.slots[0].action.customHits = [{
    key: 'frozen-hit',
    displayName: '分享快照伤害段',
    multiplier: 0.01,
    levels: { M3: 0.02 },
    element: character.element,
    skillType: skill.buttonType,
  }];
  const frozenRuntime = buildMobileRuntimeState(normalizeMobileDraft(draft), catalog);
  assert.deepEqual(
    frozenRuntime.slotCalculations[draft.slots[0].id]?.result.hits.map((hit) => hit.hit.key),
    ['frozen-hit'],
  );
  assert.notEqual(frozenRuntime.report.totalExpected, runtime.report.totalExpected);
  delete draft.slots[0].action.customHits;

  draft.slots[0].action.anomalyDamages = [{
    id: 'mobile-test-burn',
    key: 'burn',
    label: '燃烧',
    kind: 'damage',
    category: 'magic',
    level: 1,
    includeDotInTotal: true,
    burnDamageMode: 'dotOnly',
    durationSeconds: 10,
    primaryText: '燃烧 Lv1',
    secondaryText: '160% 初始 Hit',
    tertiaryText: '仅持续总伤 · 10s',
    selectedBuffIds: [],
  }];
  const runtimeWithBurn = buildMobileRuntimeState(draft, catalog);
  const burnCalculation = runtimeWithBurn.slotCalculations[draft.slots[0].id];
  assert.ok(burnCalculation?.specialSegments?.some((segment) => segment.compactTitle.includes('燃烧')));
  assert.ok(runtimeWithBurn.report.totalExpected > runtime.report.totalExpected);

  const stackedArtsBuff = { id: 'stacked-arts', name: 'stacked-arts', displayName: '每层技艺 +16',
    type: 'sourceSkillBoost', value: 16, category: 'countable' as const, maxStacks: 3, refCount: 1 };
  const artsDraft = structuredClone(draft);
  const artsAction = artsDraft.slots[0].action!;
  artsAction.buffs = [stackedArtsBuff];
  artsAction.anomalyDamages[0].selectedBuffIds = [stackedArtsBuff.id];
  const artsAtStack = (count: number) => {
    artsAction.buffStackCounts = { [stackedArtsBuff.id]: count };
    return buildMobileRuntimeState(artsDraft, catalog).slotCalculations[artsDraft.slots[0].id].specialSegments[0];
  };
  const firstArtsStack = artsAtStack(1);
  const fullArtsStacks = artsAtStack(3);
  assert.equal(Number(fullArtsStacks.sourceSkillBoostText) - Number(firstArtsStack.sourceSkillBoostText), 32);
  assert.ok(fullArtsStacks.expectedValue > firstArtsStack.expectedValue);

  const sharedBuff = runtime.availableBuffs[0];
  assert.ok(sharedBuff && draft.slots[0].action);
  draft.slots[0].action.buffs = [sharedBuff];
  draft.slots[0].action.buffStackCounts = { [sharedBuff.id]: 2 };
  const desktopPayload = mobileDraftToTimelinePayload(draft, catalog);
  const persistedButton = desktopPayload.skillButtonTable['mobile-test-action'];
  const timelineButton = desktopPayload.timelineData.staffLines[0]?.buttons[0];
  assert.deepEqual(persistedButton.selectedBuff, [sharedBuff.id]);
  assert.deepEqual(persistedButton.panelConfig?.selectedBuff, [sharedBuff.id]);
  assert.deepEqual(timelineButton?.buffIds, [sharedBuff.id]);
  assert.deepEqual(validateTimelinePayload(desktopPayload), { ok: true, issues: [] });

  const restoredMobileDraft = timelinePayloadToMobileDraft(desktopPayload, catalog);
  assert.deepEqual(restoredMobileDraft.slots[0]?.action?.buffs.map((buff) => buff.id), [sharedBuff.id]);
  assert.equal(restoredMobileDraft.slots[0]?.action?.buffStackCounts[sharedBuff.id], 2);

  const sourceCandidate = runtimeWithBurn.availableBuffs.find((buff) => (
    buff.ownerCharacterId === character.id
    && (buff.ownerBuffDomain === 'operator' || buff.ownerBuffDomain === 'weapon' || buff.ownerBuffDomain === 'equipment')
    && buff.effectKind !== 'extraHit'
  ));
  assert.ok(sourceCandidate);
  draft.slots[0].action.buffs = [{
    ...sourceCandidate,
    ownerCharacterId: undefined,
    ownerBuffDomain: undefined,
    ownerBuffGroup: undefined,
  }];
  draft.activePage = 'report';
  draft.updatedAt += 1;
  const runtimeWithRdps = buildMobileRuntimeState(draft, catalog);
  assert.ok(runtimeWithRdps.report.rdps);
  assert.equal(runtimeWithRdps.report.rdps.characters[0]?.characterId, character.id);
  assert.ok(runtimeWithRdps.report.rdps.sources.some((source) => source.characterId === character.id));
  assert.ok(runtimeWithRdps.report.rdps.diagnostics.resolvedLegacyDefinitionCount > 0);
  assert.ok(runtimeWithRdps.report.rdps.directDamageTotal > 0);
  assert.ok(
    runtimeWithRdps.report.rdps.sources.some((source) => (
      source.characterId === character.id
      && source.domain === 'operator'
      && source.directDamage > 0
    )),
  );
  assert.ok(Math.abs(runtimeWithRdps.report.rdps.residualTotal) < 1e-6);
  assert.ok(runtimeWithRdps.report.rdps.accountingError < 1e-6);

  const sui = catalog.characters.find((candidate) => candidate.id === SUI_OPERATOR);
  assert.ok(sui);
  const suiWithStages: Character = {
    ...sui,
    sandboxSkills: [
      ...(sui.sandboxSkills ?? []).filter((entry) => !['skill-B-2', 'skill-B-3', INK_SETTLEMENT_SKILL].includes(entry.id)),
      { id: 'skill-B-2', buttonType: 'B', displayName: '起墨', hitCount: 0, customHits: [] },
      { id: 'skill-B-3', buttonType: 'B', displayName: '收笔', hitCount: 0, customHits: [] },
      { id: INK_SETTLEMENT_SKILL, buttonType: 'B', displayName: '笔意结算', hitCount: 0, customHits: [] },
    ],
  };
  const mechanicsCatalog = {
    ...catalog,
    characters: catalog.characters.map((candidate) => candidate.id === SUI_OPERATOR ? suiWithStages : candidate),
  };
  const newAction = (
    actor: Character, key: string, id: string, facts?: MobileTimelineAction['combatFacts'],
  ): MobileTimelineAction => {
    const selectedSkill = actor.sandboxSkills?.find((candidate) => candidate.id === key);
    assert.ok(selectedSkill, `${actor.name} ${key}`);
    return {
      id, operatorId: actor.id, skillType: selectedSkill.buttonType,
      runtimeSkillId: key, skillName: selectedSkill.displayName, combatFacts: facts,
      buffs: [], buffStackCounts: {}, buffStackCountsByHitKey: {}, globallyDisabledBuffIds: [],
      disabledBuffIdsByHitKey: {}, disabledHitKeys: [], targetResistance: {},
    };
  };
  const withMechanics = createEmptyMobileDraft(200);
  withMechanics.selectedOperatorIds = [sui.id, character.id];
  for (const actor of [suiWithStages, character]) {
    withMechanics.operatorConfigs[actor.id] = createDefaultMobileOperatorConfig(actor);
  }
  withMechanics.activeOperatorId = sui.id;
  withMechanics.operatorConfigs[sui.id].skillLevels.B = 'M3';
  withMechanics.slots[0].action = newAction(suiWithStages, 'skill-B-2', 'ink-start');
  withMechanics.slots[1].action = newAction(character, skill.id, 'before');
  const settlement = newAction(suiWithStages, INK_SETTLEMENT_SKILL, 'ink-settle');
  withMechanics.slots[2].action = settlement;
  withMechanics.slots[3].action = newAction(suiWithStages, 'skill-B-3', 'ink-end');
  const after = newAction(character, skill.id, 'after');
  withMechanics.slots[4].action = after;
  const unset = buildMobileRuntimeState(withMechanics, mechanicsCatalog);
  assert.equal(unset.report.mechanics, undefined);
  const withSelections = [
    { actionId: 'before', hitKey: unset.slotCalculations[withMechanics.slots[1].id].result.hits[0].hit.key },
    { actionId: 'after', hitKey: unset.slotCalculations[withMechanics.slots[4].id].result.hits[0].hit.key },
  ];
  settlement.combatFacts = { inkSelection: withSelections };
  const played = buildMobileRuntimeState(withMechanics, mechanicsCatalog);
  const playedSlot = (index: number) => played.slotCalculations[withMechanics.slots[index].id];
  const ink = played.report.mechanics?.events.find((event) => event.kind === 'ink');
  assert.equal(ink?.buttonId, 'ink-settle');
  assert.equal(ink?.element, 'ice');
  assert.equal(playedSlot(0).result.hits.length, 0);
  assert.equal(playedSlot(3).result.hits.length, 0);
  assert.equal(playedSlot(2).result.hits.length, 0);
  assert.equal(playedSlot(2).inkSettlement?.hits.length, 2);
  const recordedHits = [playedSlot(1), playedSlot(4)].map((row) => row.result.hits[0]);
  assert.ok(ink && Math.abs(ink.expected - recordedHits.reduce((sum, row) => sum + row.expected.final, 0) * 0.13) < 1e-8);
  assert.equal(playedSlot(2).result.summary.totalExpected, ink.expected);
  assert.ok(Math.abs(ink.crit - recordedHits.reduce((sum, row) => sum + row.crit.final, 0) * 0.13) < 1e-8);
  assert.ok(Math.abs(ink.nonCrit - recordedHits.reduce((sum, row) => sum + row.nonCrit.final, 0) * 0.13) < 1e-8);
  assert.ok(Math.abs(played.report.totalExpected - unset.report.totalExpected - ink.expected) < 1e-8);
  const coldTotal = (report: typeof played.report) => report.byElement?.find((row) => row.element === '寒冷')?.expected ?? 0;
  assert.ok(Math.abs(coldTotal(played.report) - coldTotal(unset.report) - ink.expected) < 1e-8);

  // These are real Buff instances attached to the actual settlement slot.
  settlement.buffs = ['iceAmplify', 'iceVulnerability', 'critRateBoost'].map((type) => ({
    id: 'test-' + type, name: type, displayName: type, sourceName: '测试', type, value: 0.8, refCount: 1,
  }));
  settlement.targetResistance = { iceResistance: 80 };
  const buffed = buildMobileRuntimeState(withMechanics, mechanicsCatalog);
  assert.deepEqual(buffed.report.mechanics?.events, played.report.mechanics?.events);
  assert.equal(buffed.report.totalExpected, played.report.totalExpected);
  settlement.buffs = [];
  settlement.targetResistance = {};
  after.disabledHitKeys = [withSelections[1].hitKey];
  assert.equal(buildMobileRuntimeState(withMechanics, mechanicsCatalog).slotCalculations[withMechanics.slots[2].id].inkSettlement?.hits.length, 1);
  after.disabledHitKeys = [];

  withMechanics.activePage = 'report';
  const replayWithRdps = buildMobileRuntimeState(withMechanics, mechanicsCatalog).report;
  assert.ok(replayWithRdps.rdps && replayWithRdps.rdps.accountingError < 1e-6);
  assert.ok(Math.abs(replayWithRdps.totalExpected - played.report.totalExpected) < 1e-8);
  const roundTrip = timelinePayloadToMobileDraft(mobileDraftToTimelinePayload(withMechanics, mechanicsCatalog), mechanicsCatalog);
  const recovered = roundTrip.slots.find((slot) => slot.action?.id === 'ink-settle')?.action;
  assert.deepEqual(recovered?.combatFacts, { inkSelection: withSelections });
  assert.equal(recovered?.runtimeSkillId, INK_SETTLEMENT_SKILL);
  assert.equal(recovered?.skillName, '笔意结算');
  assert.deepEqual(buildMobileRuntimeState(roundTrip, mechanicsCatalog).report.mechanics?.events, played.report.mechanics?.events);

  const crossTypeConfig = createDefaultMobileOperatorConfig(suiWithStages);
  crossTypeConfig.skillLevels.E = 'L1';
  const crossTypeAction = newAction(suiWithStages, 'skill-B-1', 'cross-type-hit');
  crossTypeAction.customHits = [{
    key: 'different-skill-type', displayName: '战技按键连携伤害', element: 'nature',
    skillType: 'E', multiplier: 1, levels: { L1: 2, M3: 5 },
  }];
  assert.equal(resolveMobileSkillTemplate(suiWithStages, crossTypeConfig, crossTypeAction).hits[0].multiplier, 2);
} finally {
  globalThis.fetch = originalFetch;
  if (originalWindow) {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
  } else {
    Reflect.deleteProperty(globalThis, 'window');
  }
}
