import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMobileCatalog } from './mobileCatalog';
import { createDefaultMobileOperatorConfig, createEmptyMobileDraft } from './mobileDraft';
import { buildMobileRuntimeState } from './mobileRuntime';
import type { Character } from '../types';
import type { SkillButtonBuff } from '../types/storage';
import type { MobileDraft, MobileTimelineAction } from './model';

const oldWindow = Object.getOwnPropertyDescriptor(globalThis,'window');
const oldFetch = globalThis.fetch;
const publicRoot = new URL('../../public/',import.meta.url);
Object.defineProperty(globalThis,'window',{configurable:true,value:{location:{origin:'https://fixtures.example'}}});
globalThis.fetch = async (input) => {
  const request = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const relative = new URL(request,'https://fixtures.example').pathname.replace(/^\/+/, '');
  try { return new Response(readFileSync(new URL(relative,publicRoot),'utf8')); }
  catch { return new Response(null,{status:404}); }
};
try {
  const catalog = await loadMobileCatalog();
  const operator = (id: string) => {
    const found = catalog.characters.find((c)=>c.id===id);
    assert.ok(found,id);
    return found;
  };
  const typhoe = operator('tifeng');
  const yvonne = operator('yifeng');
  function makeDraft(actor: Character, skills: string[]): MobileDraft {
    const draft = createEmptyMobileDraft();
    draft.selectedOperatorIds=[actor.id];
    draft.operatorConfigs[actor.id]=createDefaultMobileOperatorConfig(actor);
    draft.operatorConfigs[actor.id].skillLevels.Q='M3';
    draft.operatorConfigs[actor.id].skillLevels.A='L1';
    skills.forEach((id,i)=>{
      const skill=actor.sandboxSkills?.find((s)=>s.id===id);
      assert.ok(skill,actor.id+' '+id);
      draft.slots[i].action={id:'test-'+i,operatorId:actor.id,runtimeSkillId:id,skillName:skill.displayName,skillType:skill.buttonType,
        buffs:[],buffStackCounts:{},buffStackCountsByHitKey:{},globallyDisabledBuffIds:[],disabledBuffIdsByHitKey:{},disabledHitKeys:[],targetResistance:{}};
    });
    return draft;
  }
  function attach(draft: MobileDraft, index: number, buffs: SkillButtonBuff[]) {
    const action=draft.slots[index].action;
    assert.ok(action);
    action.buffs=structuredClone(buffs);
    for (const buff of buffs) action.buffStackCounts[buff.id]=buff.maxStacks??1;
  }
  function run(draft: MobileDraft) {
    const runtime=buildMobileRuntimeState(draft,catalog);
    const slots=draft.slots.filter(s=>s.action).map(s=>runtime.slotCalculations[s.id]);
    assert.ok(Math.abs(runtime.report.totalExpected-slots.reduce((sum,s)=>sum+s.result.summary.totalExpected,0))<1e-6);
    return {runtime,slots,extra:(i:number)=>slots[i].specialSegments?.filter(s=>s.sourceKind==='buff-extra-hit')??[]};
  }
  const rainSequence=makeDraft(typhoe,['skill-Q-1','skill-A-2','skill-A-5']);
  const raw=run(rainSequence);
  const rainCards=raw.runtime.availableBuffs.filter(b=>b.ownerCharacterId==='tifeng' && b.extraHitConfig?.attackOrder);
  assert.deepEqual(rainCards.map(b=>b.extraHitConfig?.attackOrder).sort(),['finalRain','rain']);
  assert.deepEqual(rainCards.map(b=>b.extraHitConfig?.levels?.M3).sort((a,b)=>(a??0)-(b??0)),[.75,2]);
  assert.equal(raw.slots[0].result.hits.length,1);
  assert.equal(raw.slots[0].result.hits[0].hit.multiplier,3);
  assert.equal(raw.extra(1).length,0);
  attach(rainSequence,0,rainCards);
  attach(rainSequence,1,rainCards);
  const fired=run(rainSequence);
  assert.equal(fired.extra(0).length,0);
  assert.deepEqual(fired.extra(1).map(s=>s.title.includes('强化箭雨')),[false,false,false,false,true]);
  assert.equal(fired.extra(2).length,0);
  assert.ok(fired.runtime.report.totalExpected>raw.runtime.report.totalExpected);
  const lowerQ=structuredClone(rainSequence);
  lowerQ.operatorConfigs.tifeng.skillLevels.Q='L1';
  const lower=run(lowerQ);
  for(const index of [0,4]) {
    const card=rainCards.find(b=>b.extraHitConfig?.attackOrder===(index===0?'rain':'finalRain'))!;
    const levels=card.extraHitConfig!.levels!;
    const ratio=lower.extra(1)[index].expectedValue/fired.extra(1)[index].expectedValue;
    assert.ok(Math.abs(ratio-levels.L1/levels.M3)<1e-6);
  }
  const partial=structuredClone(rainSequence);
  const rain = rainCards.find(card => card.extraHitConfig?.attackOrder === 'rain')!;
  const finalRain = rainCards.find(card => card.extraHitConfig?.attackOrder === 'finalRain')!;
  partial.slots[1].action!.globallyDisabledBuffIds.push(finalRain.id);
  partial.slots[1].action!.buffStackCounts[rain.id] = 3;
  attach(partial,2,[finalRain]);
  const remaining=run(partial);
  assert.equal(remaining.extra(1).length,3);
  assert.ok(remaining.extra(1).every(hit=>!hit.title.includes('强化箭雨')));
  assert.equal(remaining.extra(2).length,1);
  assert.ok(remaining.extra(2)[0].title.includes('强化箭雨'));
  const singles=makeDraft(typhoe,['skill-Q-1','skill-A-5','skill-A-5','skill-A-5','skill-A-5','skill-A-6']);
  for(let i=1;i<=5;i++) {
    attach(singles,i,[i === 5 ? finalRain : rain]);
    singles.slots[i].action!.buffStackCounts[rain.id] = 1;
  }
  const split=run(singles);
  assert.deepEqual([1,2,3,4,5].map(i=>split.extra(i).length),[1,1,1,1,1]);
  assert.ok(split.extra(5)[0].title.includes('强化箭雨'));

  const ice=makeDraft(yvonne,['skill-Q-1','skill-A-4','skill-A-5']);
  const normalIce=run(ice);
  assert.equal(normalIce.slots[0].result.summary.totalExpected,0);
  assert.equal(normalIce.extra(2).length,0);
  const freezeCard=normalIce.runtime.availableBuffs.find(b=>b.ownerCharacterId==='yifeng' && b.extraHitConfig?.attackOrder==='frozenFinisher');
  assert.ok(freezeCard);
  attach(ice,2,[freezeCard]);
  const frozen=run(ice);
  assert.equal(frozen.extra(2).length,1);
  assert.deepEqual(frozen.slots.slice(1).map(s=>s.result.hits[0].hit.multiplier),[.2,3]);
  assert.deepEqual(frozen.slots.slice(1).map(s=>s.result.hits[0].hit.skillType),['A','A']);
  const iceLowQ=structuredClone(ice);
  iceLowQ.operatorConfigs.yifeng.skillLevels.Q='L1';
  assert.deepEqual(run(iceLowQ).slots.slice(1).map(s=>s.result.hits[0].hit.multiplier),[.089,1.33]);
  const normalBonus: SkillButtonBuff={...freezeCard,id:'normal-only',name:'普攻增伤',displayName:'普攻增伤',
    effectKind:undefined,extraHitConfig:undefined,type:'normalAttackDmgBonus',value:.2,category:'condition'};
  const buffed=structuredClone(ice);
  for(const i of [1,2]) (buffed.slots[i].action as MobileTimelineAction).buffs.push(normalBonus);
  const boosted=run(buffed);
  assert.ok(boosted.slots[1].result.hits[0].expected.final>frozen.slots[1].result.hits[0].expected.final);
  assert.ok(boosted.slots[2].result.hits[0].expected.final>frozen.slots[2].result.hits[0].expected.final);
} finally {
  globalThis.fetch=oldFetch;
  if(oldWindow) Object.defineProperty(globalThis,'window',oldWindow);
  else Reflect.deleteProperty(globalThis,'window');
}
