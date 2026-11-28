import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadMobileCatalog } from './mobileCatalog';
import { createDefaultMobileOperatorConfig, createEmptyMobileDraft, normalizeMobileDraft } from './mobileDraft';
import { buildMobileRuntimeState } from './mobileRuntime';
import { buildMobileAnomalyStateSnapshot } from './mobileBuffWorkbench';
import { MINGHE_ID } from '../core/calculators/mingheManualBuffs';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldFetch = globalThis.fetch;
const fixtureOrigin = 'https://fixtures.example';
const publicRoot = new URL('../../public/', import.meta.url);
Object.defineProperty(globalThis, 'window', {configurable: true, value: {location: {origin: fixtureOrigin}}});
globalThis.fetch = async (input) => {
  const request = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const relative = new URL(request, fixtureOrigin).pathname.replace(/^\/+/, '');
  // This regression exercises the original published combination cards with their original source data.
  if (relative === 'resources/stable.json') {
    const releaseVersion = '20261128.201655.2367e77c7c6c';
    const path = 'resources/releases/' + releaseVersion + '/resource-release-manifest.json';
    const manifest = readFileSync(new URL(path, publicRoot));
    return Response.json({type:'dmg.resource-channel.v1',schemaVersion:1,channel:'stable',releaseVersion,
      publishedAt:'2026-11-28T12:16:55.250Z',releaseManifest:{path,size:manifest.byteLength,sha256:createHash('sha256').update(manifest).digest('hex')}});
  }
  try { return new Response(readFileSync(new URL(relative, publicRoot), 'utf8')); }
  catch { return new Response(null, {status:404}); }
};

try {
  const catalog = await loadMobileCatalog();
  const draft = createEmptyMobileDraft();
  const caster = catalog.characters.find(c => c.id === MINGHE_ID)!;
  const ally = catalog.characters.find(c => c.name === '佩丽卡')!;
  draft.selectedOperatorIds = [caster.id, ally.id];
  for (const operator of [caster, ally]) {
    draft.operatorConfigs[operator.id] = createDefaultMobileOperatorConfig(operator);
  }
  const skill = ally.sandboxSkills!.find(s => s.id === 'skill-B-1')!;
  draft.slots[0].action = {
    id:'manual', operatorId:ally.id, runtimeSkillId:skill.id, skillName:skill.displayName, skillType:skill.buttonType,
    buffs:[], buffStackCounts:{}, buffStackCountsByHitKey:{}, globallyDisabledBuffIds:[], disabledBuffIdsByHitKey:{}, disabledHitKeys:[], targetResistance:{},
  };
  const action = draft.slots[0].action;
  const initial = buildMobileRuntimeState(draft, catalog);
  const cards = initial.availableBuffs;
  const main = cards.find(b => b.extraHitConfig?.key === 'minghe-thunder-stage3-main-p0');
  const splash = cards.find(b => b.extraHitConfig?.key === 'minghe-thunder-stage3-nearby-p0');
  const tech = cards.find(b => b.ownerCharacterId === MINGHE_ID && /霆曦宴夜/.test(b.displayName) && b.value === 45);
  assert.ok(main && splash && tech);
  assert.equal(main.maxStacks,12);
  const near = (actual:number, expected:number) => assert.ok(Math.abs(actual-expected)<1e-6, actual+' ≠ '+expected);
  const run = () => {
    const runtime = buildMobileRuntimeState(normalizeMobileDraft(JSON.parse(JSON.stringify(draft))), catalog);
    const row = runtime.slotCalculations[draft.slots[0].id];
    near(row.result.summary.totalExpected, runtime.report.totalExpected);
    return row.specialSegments.filter(s => s.sourceKind === 'buff-extra-hit');
  };
  assert.equal(run().length,0);
  action.buffs = [main];
  action.buffStackCounts[main.id]=5;
  const baseline = run()[0].expectedValue;
  assert.ok(baseline>0);
  const sourcePanel = initial.operatorSnapshots[MINGHE_ID].panel.display;
  assert.equal(run()[0].panelAtkText, sourcePanel.atk.toFixed(0));
  assert.notEqual(sourcePanel.atk, initial.operatorSnapshots[ally.id].panel.display.atk);
  action.buffStackCounts[main.id]=1;
  near(run()[0].expectedValue,baseline/5);
  action.buffStackCounts[main.id]=12;
  near(run()[0].expectedValue,baseline*12/5);
  action.buffStackCounts[main.id]=0;
  assert.equal(run().length,0);
  action.buffStackCounts[main.id]=5;
  action.buffs.push(splash);
  action.buffStackCounts[splash.id]=5;
  near(run()[1].expectedValue, baseline*.4);
  action.globallyDisabledBuffIds=[splash.id];
  assert.equal(run().length,1);
  action.buffs.push(tech);
  near(run()[0].expectedValue/baseline, (1+(sourcePanel.sourceSkill+45)*.006)/(1+sourcePanel.sourceSkill*.006));
  action.buffs = [main];
  action.targetResistance = { electricResistance: 20 };
  near(run()[0].expectedValue, baseline*.8);
  action.targetResistance = {};
  const special = buildMobileAnomalyStateSnapshot({option:{key:'conductive',label:'导电',levelOptions:[1,2,3,4]}, level:3, sourceCharacter:caster,
    sourceSnapshot:initial.operatorSnapshots[MINGHE_ID],sourceButtonId:action.id});
  action.anomalyStateSnapshots = [special];
  near(run()[0].expectedValue, baseline*(1+special.effectValue));
  action.anomalyStateSnapshots = [];
  action.buffs = [main,tech];
  for (const [potential, expectedArts] of [['2潜',61],['5潜',76]] as const) {
    draft.operatorConfigs[caster.id].potential = potential;
    const result=run()[0];
    near(Number(result.sourceSkillBoostText),expectedArts);
    assert.match(result.baseDamageFormulaText!,new RegExp(String(expectedArts) + '\\.0 × 0\\.006'));
    action.buffs.push({...tech,id:'source-ally',name:'队友的支援',displayName:'支援',description:'全队源石技艺强度提高',value:30,ownerCharacterId:ally.id});
    near(Number(run()[0].sourceSkillBoostText),expectedArts+30);
    action.buffs.pop();
  }
} finally {
  globalThis.fetch = oldFetch;
  if (oldWindow) Object.defineProperty(globalThis,'window',oldWindow);
  else Reflect.deleteProperty(globalThis,'window');
}
