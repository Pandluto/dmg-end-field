import assert from 'node:assert/strict';
import {
  calculateMingheThundertrigger,
  calculatePurrcheGifts,
  calculateSuiInkDamage,
  calculateSweetpieSkill,
} from './operatorMechanics';

const nearly = (actual: number, expected: number) => {
  assert.ok(Math.abs(actual - expected) < 1e-8, 'Expected ' + expected + ', got ' + actual);
};

nearly(calculateSuiInkDamage(10000, 'M3').fixedDamage, 1300);
nearly(calculateSuiInkDamage(10000, 'M3', true).fixedDamage, 2000);
assert.equal(calculateSuiInkDamage(-1, 'L1').fixedDamage, 0);

const thunder = calculateMingheThundertrigger({
  attack: 1000, sourceSkill: 100, layers: 15, upgradedTalent: true, potentialOne: true, potentialFive: true,
});
assert.equal(thunder.layers, 12);
nearly(thunder.targetBaseDamage, 68112);
nearly(thunder.nearbyBaseDamage, 34056);
assert.equal(thunder.crushMultiplier, 1.4);
const noThunder = calculateMingheThundertrigger({
  attack: 1000, sourceSkill: 100, layers: 0, upgradedTalent: true, potentialOne: false, potentialFive: false,
});
assert.equal(noThunder.targetBaseDamage, 0);
assert.equal(noThunder.crushMultiplier, 1);

const sweetpie = calculateSweetpieSkill('M3', 2, 3, true);
assert.equal(sweetpie.consumedLayers, 5);
assert.equal(sweetpie.effectiveLayers, 3);
assert.equal(sweetpie.burns, true);
nearly(sweetpie.multiplier, 6.6);

assert.deepEqual(calculatePurrcheGifts('M3', 2, true), { bombs: 2, crafts: 1, multiplier: 13.5 });
nearly(calculatePurrcheGifts('M3', 2, true, true).multiplier, 14.7);
assert.deepEqual(calculatePurrcheGifts('M3', 4, false), { bombs: 3, crafts: 0, multiplier: 9 });
