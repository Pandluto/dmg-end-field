import assert from 'node:assert/strict';
import {
  normalizeCombatFacts, replayTimelineMechanics, SUI_OPERATOR, INK_SETTLEMENT_SKILL,
  type MechanicAction,
} from './timelineMechanics';

const cast = (id: string, runtimeSkillId: string): MechanicAction => ({
  id, runtimeSkillId, characterId: SUI_OPERATOR, skillLevel: 'M3', hits: [],
});
const hit = (key: string, expected: number, crit: number, nonCrit: number) => ({ key, expected, crit, nonCrit });
const first: MechanicAction = {
  id: 'first', characterId: 'other-operator', hits: [hit('hit1', 10000, 15000, 8000), hit('hit2', 5000, 8000, 4000)],
};
const after: MechanicAction = {
  id: 'after', characterId: 'another-operator', hits: [hit('hit1', 5000, 10000, 4000)],
};
const open = cast('open', 'skill-B-1');
const pull = cast('pull', 'skill-B-2');
const close = cast('close', 'skill-B-3');
const settle = cast('settle', INK_SETTLEMENT_SKILL);
const ref = (actionId: string, hitKey = 'hit1') => ({ actionId, hitKey });
const selection = [ref('first'), ref('after'), ref('first'), ref('settle'), ref('removed')];
const zero = { expected: 0, crit: 0, nonCrit: 0 };

assert.deepEqual(replayTimelineMechanics([open, open, first, pull, close, after]), { events: [], settlements: [] });
const unset = replayTimelineMechanics([first, settle, close, after]);
assert.deepEqual(unset.events, []);
assert.deepEqual(unset.settlements[0].explosion, zero);
assert.equal(unset.settlements[0].candidates.length, 3);

const selected = { ...settle, facts: { inkSelection: selection } };
const playback = replayTimelineMechanics([first, open, selected, close, after]);
assert.deepEqual(playback.settlements[0].hits.map(({ actionId }) => actionId), ['first', 'after']);
assert.deepEqual(playback.settlements[0].recorded, { expected: 15000, crit: 25000, nonCrit: 12000 });
assert.deepEqual(playback.settlements[0].explosion, { expected: 1950, crit: 3250, nonCrit: 1560 });
assert.deepEqual(playback.events.map(({ buttonId, ownerId }) => [buttonId, ownerId]), [['settle', SUI_OPERATOR]]);
assert.deepEqual([playback.settlements[0].defaultStartNode, playback.settlements[0].defaultEndNode], [2, 2]);
const filtered = { ...selected, facts: { ...selected.facts, inkExcludedActors: [first.characterId] } };
const filteredPlayback = replayTimelineMechanics([first, open, filtered, close, after]);
assert.deepEqual(filteredPlayback.settlements[0].hits.map(({ actionId }) => actionId), ['after']);
assert.equal(filteredPlayback.events[0].expected, 650);
assert.deepEqual(filteredPlayback.settlements[0].selection, selection);

const atL1P1 = replayTimelineMechanics([first, { ...selected, skillLevel: 'L1', potential: 1 }, after]);
assert.ok(Math.abs(atL1P1.settlements[0].rate - 0.15) < 1e-10);
assert.ok(Math.abs(atL1P1.events[0].expected - 2250) < 1e-8);
const disabled = { ...after, hits: after.hits.map((row) => ({ ...row, disabled: true })) };
assert.equal(replayTimelineMechanics([first, selected, disabled]).events[0].expected, 1300);
assert.equal(replayTimelineMechanics([selected, after]).events[0].expected, 650);
const updated = { ...after, hits: [hit('hit1', 8000, 12000, 6800)] };
assert.equal(replayTimelineMechanics([first, selected, updated]).events[0].expected, 2340);

for (const override of [0, 1234]) {
  const overridden = { ...selected, facts: { ...selected.facts, inkOverride: override } };
  assert.deepEqual(replayTimelineMechanics([first, overridden, after]).settlements[0].explosion,
    { expected: override, crit: override, nonCrit: override });
}
const alternate = { ...selected, id: 'another-settlement', facts: { inkSelection: [ref(first.id, 'hit2')] } };
const both = replayTimelineMechanics([first, selected, alternate, after]);
assert.deepEqual(both.events.map(({ expected }) => expected), [1950, 650]);

assert.deepEqual(normalizeCombatFacts({
  atSeconds: 0, mingheSprintHits: 4, inkOverride: 0,
  inkExcludedActors: ['one', 'one', '', null],
  inkSelection: [...selection, {}, null, { actionId: '   ', hitKey: 'hit1' }], inkExpiryNode: 4, transferInkTo: 'old-target',
}), { atSeconds: 0, mingheSprintHits: 4, inkOverride: 0, inkSelection: selection.filter((_, index) => index !== 2), inkExcludedActors: ['one'] });
assert.equal(normalizeCombatFacts({ inkSelection: [], inkOverride: -1 }), undefined);
const marked = normalizeCombatFacts({ targetLayerMarkers: { fracture: 0, fire: 3, electric: 4, ice: -1, nature: 4.1, other: 2 } });
assert.deepEqual(marked, { targetLayerMarkers: { fracture: 0, fire: 3, electric: 4 } });
assert.deepEqual(replayTimelineMechanics([{ ...first, facts: marked }, selected, after]).events,
  replayTimelineMechanics([first, selected, after]).events);
