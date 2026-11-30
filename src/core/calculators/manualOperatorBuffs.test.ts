import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manualHit, projectManualOperatorBuffs } from './manualOperatorBuffs';
import { resolveOperatorActionBuffs, resolveOperatorActionHits } from './operatorConditionalMultiplier';
import { calculateBuffTotals } from './buffCalculator';
import { mingheThunderBase, sourceArtsAtButton } from './mingheManualBuffs';
import { replayTimelineMechanics } from './timelineMechanics';
import type { ManualOperatorEffect } from '../domain/operatorModifier';
import type { SkillButtonBuff } from '../../types/storage';
import type { ResolvedHitTemplate } from './skillDamage.types';

const sui = 'chr_0036_jsspsi';
const minghe = 'chr_0037_minghe';
function card(id: string, ownerCharacterId: string, manualEffects: ManualOperatorEffect[] = []): SkillButtonBuff {
  return { id, name:'operator-studio:'+ownerCharacterId+':talent:'+id, ownerCharacterId, displayName:id, refCount:1,
    type:'multiplierBonus', value:0.9, manualOperatorCard:true, ...(manualEffects.length && {manualEffects}) };
}
const hit: ResolvedHitTemplate = {key:'hit1',displayName:'首击',multiplier:3,element:'ice',skillType:'E'};
const perLayer = card('sui-infliction-per-layer',sui);
const potential = card('sui-p5',sui,[
  {field:'multiplier',op:'add',skill:'skill-E-1',hitKey:'hit1',sourceSkill:'skill-E-2',skipWhenLegacyLayer:true},
  {field:'multiplier',op:'multiply',skill:'skill-E-1',value:1.15},
  {field:'value',op:'multiply',buffEffectId:perLayer.id,value:1.15},
]);
const manualScope = {operatorId:sui,runtimeSkillId:'skill-E-1',potential:'满潜',manualPotentialBuffs:true,
  potentialModifiers:[],manualAction:true,multiplierOf:()=>0.5};
assert.equal(resolveOperatorActionHits([hit],manualScope)[0].multiplier,3);
assert.equal(resolveOperatorActionHits([hit],{...manualScope,manualAction:false})[0].multiplier,3.5*1.15);
const selected = resolveOperatorActionBuffs([potential,perLayer],manualScope);
assert.equal(manualHit(hit,sui,'skill-E-1',selected).multiplier,3.5*1.15);
assert.equal(manualHit({...hit,key:'hit2'},sui,'skill-E-1',selected).multiplier,3*1.15);
assert.equal(manualHit(hit,sui,'skill-Q-1',selected).multiplier,3);
assert.equal(selected.find((entry)=>entry.id===perLayer.id)?.value,0.5*1.15);
assert.equal(calculateBuffTotals([potential]).multiplierBonus,0);
const onLegacyLayer = resolveOperatorActionBuffs([potential,perLayer],{...manualScope,legacyLayerActionPresent:true});
assert.equal(manualHit(hit,sui,'skill-E-1',onLegacyLayer).multiplier,3*1.15);
assert.equal(onLegacyLayer.length,1);

const official = JSON.parse(readFileSync(new URL('../../../public/data/default-local-data.json', import.meta.url), 'utf8'));
const typhoea = official.storage.local['def.operator-editor.library.v1'].tifeng.buffs;
const hunter = typhoea.talent.effects['tifuluosi-hunter-arrow-multiplier'];
const airbornePotential = typhoea.potential.effects['tifuluosi-p1-aerial-normal-multiplier'];
const airborneHit: ResolvedHitTemplate = { ...hit, multiplier: 0.65, element: 'nature', skillType: 'A' };
const hunterCard = card(hunter.effectId, 'tifeng', hunter.manualEffects);
const airbornePotentialCard = card(airbornePotential.effectId, 'tifeng', airbornePotential.manualEffects);
assert.equal(manualHit(airborneHit, 'tifeng', 'skill-A-5', [hunterCard]).multiplier, 1.04);
assert.equal(manualHit(airborneHit, 'tifeng', 'skill-A-5', [hunterCard, airbornePotentialCard]).multiplier, 1.248);
assert.equal(manualHit(airborneHit, 'tifeng', 'skill-A-1', [hunterCard, airbornePotentialCard]).multiplier, 0.65);
assert.equal(manualHit(airborneHit, 'ally', 'skill-A-5', [hunterCard, airbornePotentialCard]).multiplier, 0.65);
assert.ok(projectManualOperatorBuffs([hunterCard, airbornePotentialCard], 'tifeng', () => undefined)
  .every(buff => buff.type === undefined && buff.multiplier === undefined));
const arrowfield = typhoea.skill.effects['tifuluosi-arrowfield-additional-ticks'];
assert.equal(arrowfield.maxStacks, 17);
assert.equal(arrowfield.extraHitConfig.skillType, 'E');
const arrowfieldBaseHit = official.storage.local['def.operator-editor.library.v1'].tifeng.skills['skill-E-1'].hitMeta.hit2;
assert.equal(Object.keys(arrowfield.levels).length, 12);
for (const [rank, multiplier] of Object.entries(arrowfield.levels)) {
  assert.ok(Math.abs(Number(multiplier) - arrowfieldBaseHit.levels[rank]) < 1e-7);
}

const main: SkillButtonBuff = {...card('minghe-thunder',minghe),type:undefined,effectKind:'extraHit',extraHitConfig:{
  key:'minghe-thunder',damageType:'electric',skillType:'',baseMultiplier:3.3,imbalanceValue:0,cooldownSeconds:0,
  trigger:'physicalAbnormal',mingheThunder:{artsPerPoint:0}}};
const arts = card('arts',minghe,[{field:'thunderArtsPerPoint',op:'set',value:0.006}]);
const talent = card('arts-p5',minghe,[{field:'thunderArtsPerPoint',op:'multiply',value:1.2}]);
const nearby = card('nearby',minghe,[{field:'thunderNearbyFactor',op:'set',value:0.4}]);
const nearbyP1 = card('nearby-p1',minghe,[{field:'thunderNearbyFactor',op:'set',value:0.5,requiresBuffEffectId:nearby.id}]);
const smash = card('smash',minghe,[{field:'smashMultiplier',op:'set',value:1.2}]);
const smashP1 = card('smash-p1',minghe,[{field:'smashMultiplier',op:'set',value:1.4}]);
const project = (cards: SkillButtonBuff[])=>projectManualOperatorBuffs([main,...cards],'ally',()=>undefined);
const near = (actual:number,expected:number) => assert.ok(Math.abs(actual-expected)<1e-7, actual+' ≠ '+expected);
const damage = (cards:SkillButtonBuff[])=>mingheThunderBase(project(cards)[0].extraHitConfig!,5,{atk:1000,sourceSkill:100})!.baseDamage;
near(damage([]),16500);
near(damage([talent]),16500);
near(damage([arts,nearbyP1]),26400);
near(damage([arts,nearby]),10560);
near(damage([talent,nearbyP1,arts,nearby]),14190);
near(damage([nearby,arts,talent,nearbyP1]),14190);
assert.deepEqual(project([smashP1,smash]).flatMap((entry)=>entry.multiplier?.coefficient??[]),[1.4]);
const bonus: SkillButtonBuff = {...card('personal-arts',minghe),type:'sourceSkillBoost',value:16};
assert.equal(sourceArtsAtButton(100,'ally',[bonus]),116);

const settlement = {id:'ink',characterId:sui,runtimeSkillId:'skill-B-4',hits:[],skillLevel:'M3',potential:5};
near(replayTimelineMechanics([settlement]).settlements[0].rate,0.2);
near(replayTimelineMechanics([{...settlement,inkRateBonus:0}]).settlements[0].rate,0.13);
near(replayTimelineMechanics([{...settlement,inkRateBonus:0.07}]).settlements[0].rate,0.2);
