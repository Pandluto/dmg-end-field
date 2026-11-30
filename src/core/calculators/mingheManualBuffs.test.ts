import assert from 'node:assert/strict';
import { buildAnomalyDamageSegments } from '../../components/CanvasBoard/skillButtonAnomalyDamage';
import { evaluateDamageReportContext, type ResolvedButtonInputs } from '../services/damageReportService';
import { calculateBuffTotals, calculateFragileRate } from './buffCalculator';
import { calculateHitBuffZones } from './buffZoneCalculator';
import { doesBuffApplyToResolvedHit } from '../services/singleHitMultiplierBonus';
import { normalizeExtraHitConfig } from '../services/buffExtraHit';
import { buildAnomalyStateSnapshotBuffs } from '../services/anomalyStateBuffs';
import { buildMobileAnomalyStateSnapshot } from '../../mobile/mobileBuffWorkbench';
import { MINGHE_ID, mingheThunderBase, sourceArtsAtButton } from './mingheManualBuffs';
import type { DamageBonusSnapshot, SkillButtonBuff } from '../../types/storage';

const near = (actual:number,expected:number) => assert.ok(Math.abs(actual-expected)<1e-7,actual+' ≠ '+expected);
const emptyBonus = {} as DamageBonusSnapshot;
const source = {atk:1000,sourceSkill:100,damageBonus:emptyBonus};
const host = {atk:99999,critRate:1,critDmg:9};
const config = normalizeExtraHitConfig({key:'minghe-thunder-stage3-main-p0',damageType:'electric',skillType:'',baseMultiplier:3.3,
  trigger:'physicalAbnormal',mingheThunder:{artsPerPoint:.006}});
const card = {id:'minghe-thunder-stage3-main-p0',name:'殷雷引爆',displayName:'殷雷引爆·主目标',ownerCharacterId:MINGHE_ID,
  ownerBuffDomain:'operator',category:'countable',maxStacks:12,effectKind:'extraHit',extraHitConfig:config,refCount:1} as const;
const specific = {...card,id:'minghe-smash-boost-p0',name:'殷雷·猛击增伤',type:'multiplierBonus',category:'condition',effectKind:'modifier',value:0,multiplier:{coefficient:1.2}};
const artsBuff: SkillButtonBuff = {id:'team', name:'霆曦宴夜', type:'sourceSkillBoost', value:45, refCount:1};
near(mingheThunderBase(config,5,source)!.baseDamage,26400);
near(mingheThunderBase({...config,baseMultiplier:2.2,mingheThunder:{artsPerPoint:0}},5,source)!.baseDamage,11000);
near(mingheThunderBase({...config,mingheThunder:{artsPerPoint:.0072,nearbyFactor:.5}},5,source)!.baseDamage,14190);
assert.equal(mingheThunderBase(config,99,source)!.count,12);
near(sourceArtsAtButton(100,'ally',[artsBuff]),145);
near(sourceArtsAtButton(100,'ally',[{...artsBuff,id:'self',name:'别人的自身技艺'}]),100);
assert.ok(!doesBuffApplyToResolvedHit(specific,{key:'hit1',displayName:'普通命中',skillType:'B',element:'physical',multiplier:2}));

function segments(layers:number,extraBuffs:SkillButtonBuff[]=[],hasSource=true) {
  return buildAnomalyDamageSegments({buttonCharacterId:'ally',minghePanel:hasSource?source:undefined,panelBase:null,panelData:host,hitCards:[],
    selectedAnomalyDamages:[],damageBonus:{...emptyBonus,allDmgBonus:1},fullCombinedModifierBuffList:extraBuffs,extraHitBuffList:[card],
    buffStackCounts:{[card.id]:layers},manuallyDisabledBuffIdsBySegmentKey:{},getEffectiveCharacterSourceSkillBoost:()=>9999});
}
const rows=segments(5);
assert.equal(rows.length,1);
assert.match(rows[0].baseDamageFormulaText!,/26400/);
assert.match(rows[0].formulaText,/2640\.0%$/);
near(rows[0].expectedValue,13200);
near(rows[0].nonCritValue,13200);
near(rows[0].critValue,13200);
near(segments(3)[0].expectedValue,7920);
near(segments(5,[specific])[0].expectedValue,13200);
near(segments(5,[],false)[0].expectedValue,0);
assert.match(segments(5,[],false)[0].baseDamageFormulaText!,/配置明河/);

// The report row belongs to the host action, whose attack, crit and damage bonus deliberately differ.
const report:ResolvedButtonInputs={
  button:{id:'ally-action',staffIndex:0,nodeIndex:0,nodeNumber:1,characterName:'队友',characterId:'ally',skillType:'B',position:{x:0,y:0},selectedBuff:[card.id],buffStackCounts:{[card.id]:5}},
  runtimeButton:{id:'ally-action',characterId:'ally',characterName:'队友',skillType:'B',position:{x:0,y:0},lineIndex:0,staffIndex:0,isDragging:false,isSelected:false,isFromSandbox:true},
  orderIndex:0,resolvedTemplate:null,panel:host,panelBase:null,damageBonus:{...emptyBonus,allDmgBonus:1},minghePanel:source,
  disabledBuffIdsBySegmentKey:{},disabledHitKeys:[],buffStackCountsByHitKey:{},disabledBuffIdsByHitKey:{},singleHitBuffTargetByBuffId:{},
  allBuffs:[card],globallyDisabledBuffIds:new Set(),anomalyStatuses:[],anomalyStateSnapshots:[],traceIds:new Map(),
  resolvedSourceSidecar:{get:()=>undefined,set:()=>undefined,entries:()=>new Map().entries()},
};
near(evaluateDamageReportContext([report]).totalExpected,13200);

for (const arts of [0, 100, 145]) {
  const snapshotArgs = { option: {key:'conductive',label:'导电',levelOptions:[1,2,3,4]},level:3,
    sourceCharacter:{id:MINGHE_ID,name:'明河'},sourceButtonId:'ally-action',
    sourceSnapshot:{panel:{display:{sourceSkill:arts}}} };
  const ordinary = buildMobileAnomalyStateSnapshot({...snapshotArgs,special:false});
  const special = buildMobileAnomalyStateSnapshot(snapshotArgs);
  const rate = .20 * (1 + 2 * arts / (arts + 300));
  const ordinaryBuffs = buildAnomalyStateSnapshotBuffs([ordinary]);
  assert.deepEqual(ordinaryBuffs.map(buff => buff.type), ['magicFragile']);
  const otherCaster = buildMobileAnomalyStateSnapshot({...snapshotArgs,sourceCharacter:{id:'other',name:'其他干员'}});
  assert.equal(otherCaster.special, undefined);
  assert.equal(buildMobileAnomalyStateSnapshot({...snapshotArgs,special:true,sourceCharacter:{id:'other',name:'其他干员'}}).special,true);
  const modifiers = buildAnomalyStateSnapshotBuffs([special]);
  assert.deepEqual(modifiers.map(buff => [buff.displayName, buff.type]), [
    ['特殊导电·法术易伤', 'magicFragile'],
    ['特殊导电·物理易伤', 'physicalFragile'],
  ]);
  assert.deepEqual(modifiers.map(buff => buff.id), [
    `anomaly-state-snapshot-${special.id}`,
    `anomaly-state-snapshot-${special.id}-physical`,
  ]);
  for(const buff of modifiers) near(buff.value!,rate);
  near(calculateFragileRate('physical',calculateBuffTotals(ordinaryBuffs)),0);
  near(calculateFragileRate('electric',calculateBuffTotals(ordinaryBuffs)),rate);
  for (const element of ['physical','ice','electric','fire','nature'] as const) {
    near(calculateFragileRate(element,calculateBuffTotals(modifiers)),rate);
    near(calculateHitBuffZones({context:{element,skillType:'B'},buffs:modifiers,stackCounts:{},damageBonus:emptyBonus,baseSkillMultiplier:1}).fragile.finalValue,1+rate);
  }
  for(const snapshot of [ordinary,special]) {
    near(evaluateDamageReportContext([{...report,anomalyStateSnapshots:[snapshot]}]).totalExpected,13200*(1+rate));
  }
  near(segments(5,modifiers)[0].expectedValue,13200*(1+rate));
}

const smashCard = {id:'manual-smash',key:'smash',level:1,label:'猛击',primaryText:'猛击',secondaryText:'',category:'physical',kind:'damage',selectedBuffIds:[]};
for (const anomaly of [smashCard, {...smashCard,key:'knockdown',label:'倒地'}]) {
  const input={...report,allBuffs:[],button:{...report.button,anomalyConfig:{selectedDamages:[anomaly],selectedStatuses:[],selectedStateSnapshotIds:[]}}};
  const base=evaluateDamageReportContext([input]).totalExpected;
  const boosted=evaluateDamageReportContext([{...input,allBuffs:[specific]}]).totalExpected;
  near(boosted,base*(anomaly.key==='smash'?1.2:1));
}
