import assert from 'node:assert/strict';
import { createDefaultDraft, buildRuntimeOperatorTemplateFromDraft } from '../services/operatorTemplateAdapter';
import { adaptRuntimeTemplateToLegacyCharacter } from '../services/localOperatorAdapter';
import { buildConfigSnapshot } from './operatorPanelCalculator';
import { buildSnapshotOperatorCandidateBuffs } from '../services/operatorConfigCandidateBuffService';
import { normalizeDraft } from '../../components/operatorDraftPageModel';
import { resolveDesktopOperatorActionBuffs } from '../services/skillDamageTemplateResolver';
import { resolveOperatorActionHits, resolveOperatorPotentialBuffs } from './operatorConditionalMultiplier';
import { calculateBuffTotals } from './buffCalculator';
import { calculateHitBuffZones } from './buffZoneCalculator';
import { safeSessionStorage, setCharacterInput, setRuntimeOperatorTemplateMap } from '../../utils/storage';
import { createDefaultMobileOperatorConfig, createEmptyMobileDraft, normalizeMobileDraft } from '../../mobile/mobileDraft';
import { buildMobileRuntimeState } from '../../mobile/mobileRuntime';
import { normalizeOperatorEquipmentLibrary } from '../services/operatorEquipmentLibrary';
import type { MobileCatalog } from '../../mobile/model';
import type { DamageBonusSnapshot, SkillButtonBuff } from '../../types/storage';
import type { ResolvedHitTemplate } from './skillDamage.types';

const source = createDefaultDraft();
source.id = 'metadata-support';
source.name = '测试支援';
source.potentialModifiers = [
  { potential: 3, buffEffectId: 'ally-buff', field: 'value', op: 'add', value: 0.125 },
  { potential: 4, skill: 'skill-1', field: 'multiplier', hitKey: 'hit2', op: 'multiply', value: 1.5 },
];
source.buffs.skill.effects['ally-buff'] = {
  effectId: 'ally-buff', name: '支援法术增伤', type: 'magicDmgBonus', category: 'condition',
  additionalDamageBonusElement: 'ice', levelSourceSkill: 'Q', levels: {L1: 0, L9: 0.18, M3: 0.36}, value: 0.36,
};
const edited = normalizeDraft(JSON.parse(JSON.stringify(source)));
assert.deepEqual(edited.potentialModifiers, source.potentialModifiers);
assert.deepEqual(edited.buffs.skill.effects['ally-buff'].levels, source.buffs.skill.effects['ally-buff'].levels);
const template = buildRuntimeOperatorTemplateFromDraft(edited);
const character = adaptRuntimeTemplateToLegacyCharacter(template);
assert.deepEqual(character.potentialModifiers, source.potentialModifiers);
assert.equal(character.operatorBuffs?.skill.effects['ally-buff'].levelSourceSkill, 'Q');
const host = createDefaultDraft();
host.id = 'metadata-attacker';
host.name = '测试队友';
host.element = 'ice';
host.attributes.atk.level90 = 1000;
host.skills['skill-1'].hitMeta.hit1.element = 'ice';
host.skills['skill-1'].hitMeta.hit1.levels = {M3: 1, L9: 1};
const attacker = adaptRuntimeTemplateToLegacyCharacter(buildRuntimeOperatorTemplateFromDraft(host));
const inputs = {id:source.id,name:source.name,level:90,potential:'满潜',attributes:{},buffs:template.buffs,skillConfig:{Q:'L1'}};
const snapshot = buildConfigSnapshot({operator:inputs});
const candidate = buildSnapshotOperatorCandidateBuffs(snapshot).find((card) => card.displayName === '支援法术增伤')!;
assert.equal(candidate.value,0);
const mounted: SkillButtonBuff = {...candidate,id:'mounted-local-1',refCount:1};
const map = new Map<string,string>();
const originalGet = safeSessionStorage.getItem;
const originalSet = safeSessionStorage.setItem;
try {
  safeSessionStorage.getItem = (key) => map.get(key) ?? null;
  safeSessionStorage.setItem = (key,value) => { map.set(key,value); };
  setRuntimeOperatorTemplateMap({[source.id]:template});
  setCharacterInput(source.id, {potential:'满潜', skillLevels:{A:'M3',B:'M3',E:'M3',Q:'L1',Dot:'M3'},
    weapon:{name:'',potentialMode:'0潜'},equipment:{}});
  const [resolved] = resolveDesktopOperatorActionBuffs([mounted],host.id,'skill-1',false);
  assert.equal(resolved.value,0.125);
  assert.equal(calculateBuffTotals([resolved]).iceDmgBonus,0.125);
  const zones = calculateHitBuffZones({context:{element:'ice',skillType:'B'},buffs:[resolved],damageBonus:{} as DamageBonusSnapshot,baseSkillMultiplier:1});
  assert.equal(zones.damageBonus.additiveTotal,0.25);
} finally {
  safeSessionStorage.getItem = originalGet;
  safeSessionStorage.setItem = originalSet;
}

const catalog: MobileCatalog = {dataVersion:'sample',imageVersion:'sample',generatedAt:'',characters:[character,attacker],
  buffs:[],weapons:{},equipment:normalizeOperatorEquipmentLibrary({gearSets:[]})};
const draft = createEmptyMobileDraft();
draft.selectedOperatorIds = [attacker.id,character.id];
for (const actor of [attacker,character]) draft.operatorConfigs[actor.id] = createDefaultMobileOperatorConfig(actor);
draft.operatorConfigs[character.id].potential = '满潜';
draft.operatorConfigs[character.id].skillLevels.Q = 'L1';
draft.slots[0].action = {id:'ally-action',operatorId:host.id,runtimeSkillId:'skill-1',skillName:'普通攻击',skillType:'A',buffs:[],
  buffStackCounts:{},buffStackCountsByHitKey:{},globallyDisabledBuffIds:[],disabledBuffIdsByHitKey:{},disabledHitKeys:[],targetResistance:{}};
const clean = buildMobileRuntimeState(draft,catalog);
const mobileCandidate = clean.availableBuffs.find((buff)=>buff.ownerCharacterId===source.id && buff.name==='支援法术增伤')!;
assert.equal(mobileCandidate.value,0);
draft.slots[0].action.buffs = [mobileCandidate];
for(const [level,expected] of [['L1',0.125],['L9',0.305],['M3',0.485]] as const) {
  draft.operatorConfigs[source.id].skillLevels.Q = level;
  const run = buildMobileRuntimeState(normalizeMobileDraft(JSON.parse(JSON.stringify(draft))),catalog);
  const [projected] = run.slotCalculations[draft.slots[0].id].modifierBuffs!;
  assert.equal(projected.value,expected);
  assert.ok(Math.abs(run.report.totalExpected - clean.report.totalExpected*(1+2*expected))<1e-6);
}

const owner = {buffs:template.buffs, potential:'0潜', potentialModifiers:source.potentialModifiers};
assert.equal(resolveOperatorPotentialBuffs([mounted],()=>owner)[0].value,0.36);
const bits: ResolvedHitTemplate[] = ['hit1','hit2'].map((key)=>({key,displayName:key,multiplier:2,element:'ice',skillType:'B'}));
const scope = {operatorId:source.id,runtimeSkillId:'skill-1',potential:'满潜',potentialModifiers:source.potentialModifiers,multiplierOf:()=>undefined};
assert.deepEqual(resolveOperatorActionHits(bits,scope).map((hit)=>hit.multiplier),[2,3]);
assert.deepEqual(resolveOperatorActionHits(bits,{...scope,potential:'3潜'}).map((hit)=>hit.multiplier),[2,2]);
assert.equal(resolveOperatorActionHits(bits,{...scope,operatorId:'chr_0036_jsspsi',runtimeSkillId:'skill-Q-1',potentialModifiers:[]}),bits);
