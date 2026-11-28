import assert from 'node:assert/strict';
import { calculateSkillButtonDamageV2 } from './skillButtonDamageCalculatorV2';
import { inkRateBonus, manualBuffSelectionNotices, projectManualOperatorBuffs } from './manualOperatorBuffs';
import { resolveOperatorPotentialBuffs } from './operatorConditionalMultiplier';
import { mingheThunderBase } from './mingheManualBuffs';
import { buildAnomalyStateSnapshotBuffs } from '../services/anomalyStateBuffs';
import { buildMobileAnomalyStateSnapshot } from '../../mobile/mobileBuffWorkbench';
import { normalizeExtraHitConfig } from '../services/buffExtraHit';
import type { ElementType } from '../../types';
import type { DamageBonusSnapshot, SkillButtonBuff } from '../../types/storage';

const sui = 'chr_0036_jsspsi';
const purrche = 'chr_0038_purrche';
const minghe = 'chr_0037_minghe';
const sweetpie = 'chr_0040_sweetpie';

function card(owner: string, group: string, rank: number, fields: Partial<SkillButtonBuff>): SkillButtonBuff {
  const name = group + '-' + rank;
  return {id: name, name, displayName: name, refCount: 1, manualOperatorCard: true,
    ownerCharacterId: owner, alternativeGroup: group, alternativePriority: rank, ...fields};
}

function active(cards: SkillButtonBuff[]) {
  return projectManualOperatorBuffs(cards, 'ally', () => undefined);
}

function twoHits(cards: SkillButtonBuff[], elements: [ElementType,ElementType], stacks: Record<string, number> = {}) {
  const hits = elements.map((element, i) => ({ key: 'hit' + (i+1), displayName: element, element, skillType: 'B' as const, multiplier: 1 }));
  const result = calculateSkillButtonDamageV2({
    characterId: 'ally', buttonId: 'host', runtimeSkillId: 'skill-B-1', buffs: active(cards).filter((buff) => buff.effectKind !== 'extraHit'),
    buffStackCounts: stacks, damageBonus: {} as DamageBonusSnapshot, panel: { atk: 2000, critRate: 0, critDmg: 0 },
    template: {characterId: 'ally', characterName: '队友', runtimeSkillId: 'skill-B-1', displayName: '两段', buttonType: 'B', hits},
  });
  return result.hits.map((row) => Math.round(row.nonCrit.final * 1e6) / 1e6);
}

const ice = card(sui, 'ice-amp', 0, { type: 'iceAmplify', value: .36 });
const iceP3 = card(sui, 'ice-amp', 3, { type: 'iceAmplify', value: .432 });
const fireP3 = card(sui, 'fire-amp', 3, { type: 'fireAmplify', value: .432 });
assert.deepEqual(twoHits([ice,iceP3], ['ice','physical']), [1432,1000]);
assert.deepEqual(twoHits([iceP3,fireP3], ['fire','ice']), [1432,1432]);
assert.equal(manualBuffSelectionNotices([ice,iceP3], 'ally', 'skill-B-1').length, 1);

const gift = card(purrche, 'gift', 0, { type: 'magicVulnerability', value: .025 });
const giftP5 = card(purrche, 'gift', 5, { type: 'magicVulnerability', value: .03 });
assert.deepEqual(twoHits([gift], ['physical','fire']), [1000,1025]);
assert.deepEqual(twoHits([giftP5,gift], ['nature','physical']), [1030,1000]);

const ink = card(sui, 'ink', 1, { type:'multiplierBonus', value:.07, manualEffects:[{field:'inkRate',op:'add',skill:'skill-B-4',value:.07}] });
assert.deepEqual(twoHits([ink], ['electric','physical']), [1000,1000]);
assert.equal(inkRateBonus([ink], sui, 'skill-B-4'), .07);
assert.equal(inkRateBonus([ink], sui, 'skill-E-1'), 0);
assert.equal(inkRateBonus([ink], 'ally', 'skill-B-4'), 0);
assert.equal(manualBuffSelectionNotices([ink], sui, 'skill-B-4').length, 0);
assert.match(manualBuffSelectionNotices([ink], sui, 'skill-E-1')[0], /只对祀的「笔意结算」生效/);

const thunder = (rank: number, artsPerPoint: number) => card(minghe, 'thunder', rank, {
  effectKind:'extraHit', category:'countable', maxStacks:12, extraHitConfig:normalizeExtraHitConfig({
    key:'thunder-'+rank,damageType:'electric',skillType:'',baseMultiplier:3.3,trigger:'physicalAbnormal',mingheThunder:{artsPerPoint},
  }),
});
const base = thunder(0, .006);
const potential = thunder(5, .0072);
const damage = (cards: SkillButtonBuff[]) => active(cards).filter((buff)=>buff.extraHitConfig?.mingheThunder)
  .map((buff) => Math.round(mingheThunderBase(buff.extraHitConfig!,5,{atk:1000,sourceSkill:100})!.baseDamage));
assert.deepEqual(twoHits([base], ['electric','physical']), [1000,1000]);
assert.deepEqual(damage([base]), [26400]);
assert.deepEqual(twoHits([potential,base], ['electric','physical']), [1000,1000]);
assert.deepEqual(damage([base,potential]), [28380]);

const smash = (rank: number, value: number) => card(minghe, 'smash', rank, {
  type:'multiplierBonus', value, multiplier:{coefficient:value}, manualEffects:[{field:'smashMultiplier',op:'set',value}],
});
const near = (rank: number, value: number) => card(minghe, 'nearby', rank, {
  manualEffects:[{field:'thunderNearbyFactor',op:'set',value}],
});
assert.deepEqual(twoHits([smash(0,1.2),smash(1,1.4),near(0,.4),near(1,.5)], ['electric','physical']), [1000,1000]);
assert.deepEqual(active([smash(0,1.2),smash(1,1.4)]).map((buff)=>buff.multiplier?.coefficient), [1.4]);
assert.deepEqual(damage([base,near(1,.5),near(0,.4)]), [13200]);
assert.deepEqual(damage([base,near(1,.5)]), [13200]);

const armory = (rank: number, value: number) => card(sweetpie, 'armory', rank, {
  type:'magicDmgBonus',value,category:'countable',maxStacks:3,additionalDamageBonusElement:'nature',
});
const normalArmory=armory(0,.015);
const p1Armory=armory(1,.035);
for (const stacks of [0, 1, 2, 3]) {
  assert.deepEqual(twoHits([normalArmory,p1Armory], ['fire','nature'], {[p1Armory.id]:stacks}), [1000+35*stacks,1000+70*stacks]);
}

const snapshot = buildMobileAnomalyStateSnapshot({option:{key:'conductive',label:'导电',levelOptions:[1,2,3,4]},level:3,
  sourceCharacter:{id:minghe,name:'明河'},sourceButtonId:'source',special:false,sourceSnapshot:{panel:{display:{sourceSkill:0}}}});
const conductive = buildAnomalyStateSnapshotBuffs([snapshot]);
assert.equal(conductive[0].type,'magicFragile');
assert.deepEqual(twoHits([...conductive,gift], ['physical','electric']), [1000,1230]);
assert.deepEqual(twoHits([...conductive,gift,giftP5], ['physical','electric']), [1000,1236]);

// A saved pre-039 card keeps its original damage zone even after installing the corrected catalog.
const savedGift: SkillButtonBuff = {
  id:'saved-gift', name:'operator-studio:'+purrche+':skill:special-gift-vulnerability-m3',
  ownerCharacterId:purrche, ownerBuffDomain:'operator', ownerBuffGroup:'skill',
  displayName:'特殊赠礼·法术脆弱', refCount:1, type:'magicFragile', value:.025,
};
const historic = resolveOperatorPotentialBuffs([savedGift], () => ({
  potential:'0潜', manualPotentialBuffs:true, manualAction:false,
  buffs:{skill:{effects:{'special-gift-vulnerability-m3':{}}}},
}));
assert.equal(historic[0].type,'magicFragile');
assert.deepEqual(twoHits([...conductive,...historic], ['physical','electric']), [1000,1225]);

const independent = {...iceP3,id:'independent',displayName:'另一名干员',ownerCharacterId:'another'};
const notices = manualBuffSelectionNotices([independent,ice,iceP3], 'ally', 'skill-B-1');
assert.equal(notices.length,1);
assert.ok(notices[0].includes(ice.displayName!) && notices[0].includes(iceP3.displayName!));
assert.ok(!notices[0].includes(independent.displayName));
assert.deepEqual(twoHits([ice,independent,iceP3], ['ice','physical']),[1864,1000]);
