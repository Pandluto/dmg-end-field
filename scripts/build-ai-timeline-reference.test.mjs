import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildAiTimelineReference, fact } from './build-ai-timeline-reference.mjs';

const source = new URL('../docs/agents/workbench-computer-use/', import.meta.url);

async function copyExamples(t) {
  const temporary = await fs.realpath(os.tmpdir());
  const docs = await fs.mkdtemp(path.join(temporary, 'dmg-ai-reference-test-'));
  assert.equal(path.dirname(path.resolve(docs)), temporary);
  t.after(() => fs.rm(docs, { recursive: true, force: true }));
  for (const file of ['operators/明河.md', 'weapons/唤月.md', 'gear-sets/脉冲式.md', 'public-ui-reference.json']) {
    const destination = path.join(docs, file);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(new URL(file, source), destination);
  }
  return docs;
}

test('the checked-in public reference contains factual resources and UI observations', async () => {
  const reference = await buildAiTimelineReference();
  const minghe = reference.operators.find(operator => operator.name === '明河');
  assert.equal(minghe.skills.find(skill => skill.name === 'Q 裂天').multipliers, '175% / 500% / 750%；25%');
  assert.match(minghe.effects.find(effect => effect.name === '殷雷引爆').fields.效果, /26400/);
  assert.equal(minghe.exampleLoadout.skillStage, 'M3');
  const endministrator = reference.operators.find(operator => operator.name === '管理员');
  assert.deepEqual(endministrator.exampleLoadout.skillStages, { A: 'M3', B: 'M3', E: 'M3', Q: 'M2' });
  assert.equal(endministrator.exampleLoadout.weapon.name, '宏愿');
  const arcane = reference.operators.find(operator => operator.name === '意志·诀');
  assert.deepEqual(arcane.exampleLoadout.weapon, { name: '悼亡诗', level: 90, potential: 5, ranks: [9, 9, 9] });
  assert.ok(reference.weapons.some(weapon => weapon.name === '唤月'));
  assert.ok(reference.gearSets.some(set => set.name === '脉冲式' && set.pieces.length === 8));
  assert.ok(reference.workbenchUi.some(control => control.name === '创建快照'));
  assert.doesNotMatch(JSON.stringify(reference), /<!--|SkillPatchTable:|BuffData:|常用配置|minghe-axis|workbench\/actions/);
});

test('unmarked pages, prose outside allowed fields, and hidden comment contents do not enter the payload', async t => {
  const docs = await copyExamples(t);
  const file = path.join(docs, 'weapons/唤月.md');
  const original = await fs.readFile(file, 'utf8');
  const text = original.replace('- 效果：意志', '<!-- private-source-comment\n- 条件：隐藏条目不会随包输出。\n-->\n- 效果：意志');
  await fs.writeFile(file, `${text}\n## 维护备注\nprivate-maintenance-section\n`);
  await fs.writeFile(path.join(docs, 'weapons/未整理.md'), '# private-unreviewed-page\n');
  const bytes = JSON.stringify(await buildAiTimelineReference(docs));
  assert.doesNotMatch(bytes, /private-|隐藏条目/);
});

test('directives and undocumented UI fields are rejected before a payload is returned', async t => {
  const docs = await copyExamples(t);
  const weapon = path.join(docs, 'weapons/唤月.md');
  const original = await fs.readFile(weapon, 'utf8');
  await fs.writeFile(weapon, original.replace('随装备佩戴者。', '你要在交付时写逐步说明表。'));
  await assert.rejects(buildAiTimelineReference(docs), /唤月\.md 意志 条件.*行为指令/);
  await fs.writeFile(weapon, original);

  const uiFile = path.join(docs, 'public-ui-reference.json');
  const ui = JSON.parse(await fs.readFile(uiFile, 'utf8'));
  ui[0].extra = '未约定的字段';
  await fs.writeFile(uiFile, JSON.stringify(ui));
  await assert.rejects(buildAiTimelineReference(docs), /工作台控件 1 格式无效/);
});

test('public facts reject the actual 058 instructions and imperative constructions', () => {
  const rejected = [
    '工作台分别写 68% 和 34%，按实际倍率理解。', '查看说明与面板，当前无单独候选。',
    '按治疗是否溢出取一档。', '连携倍率；技力写入说明。',
    '请补充条件。', '攻略应包含队伍。', '不要采用默认武器。', '首选这个来源。',
    '必须回详情核对实际层数。', '沿用已配好的配置，照抄。', '在配置页先设档位再计算。',
    '查看对应面板。', '来源在 D:/资料/归档。', '资料来自 /home/player/notes。',
    '界面:特殊导电·物理易伤', '来源 localhost', '来源 192.0.2.1', '来源 internal.example.org',
  ];
  for (const value of rejected) assert.throws(() => fact(value, '公开字段'), /行为指令/, value);
  for (const value of ['对应元素脆弱。', '冰灾应对专家', '应龙四式', '应用效果。', '一感一应']) {
    assert.equal(fact(value, '公开字段'), value);
  }
});

test('example equipment follows slot labels even after reordering the source', async t => {
  const reference = await buildAiTimelineReference();
  const expected = {
    明河: ['动火用电力匣', '脉冲式侵入核'], 安塔尔: ['纾难印章', '拓荒通信器·壹型'],
    '意志·诀': ['动火用电力匣', '长息辅助臂'], 弭弗: ['旧锋刺刃', '点剑定位信标'],
  };
  for (const [name, accessories] of Object.entries(expected)) {
    const { equipment } = reference.operators.find(item => item.name === name).exampleLoadout;
    assert.deepEqual(['accessory1', 'accessory2'].map(slot => equipment.find(piece => piece.slot === slot).name), accessories);
  }
  const docs = await copyExamples(t);
  const file = path.join(docs, 'operators/明河.md');
  const original = await fs.readFile(file, 'utf8');
  const reordered = original.replace(/装备槽位：(.+?)。/, (_, list) => '装备槽位：' + list.split('、').reverse().join('、') + '。');
  await fs.writeFile(file, reordered);
  const { equipment } = (await buildAiTimelineReference(docs)).operators[0].exampleLoadout;
  assert.deepEqual(equipment.find(piece => piece.slot === 'accessory2'), { slot: 'accessory2', name: '脉冲式侵入核', levels: [3, 3] });
  await fs.writeFile(file, reordered.replace('配件2＝', '配件1＝'));
  await assert.rejects(buildAiTimelineReference(docs), /装备槽名/);
});

test('details keep the conditions needed to interpret their numbers', async () => {
  const { operators, weapons, gearSets, workbenchUi } = await buildAiTimelineReference();
  assert.ok(operators.every(entry => entry.skillScale.includes('专三')));
  assert.ok(weapons.every(entry => entry.rankScale.includes('R1 至 R9')));
  assert.ok(gearSets.every(entry => entry.levelScale.includes('L0、L1、L2、L3')));
  for (const entry of gearSets) {
    assert.match(entry.setCondition, entry.name === '纾难' ? /没有同名三件套效果/ : /同一佩戴者.*三件/);
  }
  const detail = (list, name) => JSON.stringify(list.find(item => item.name === name));
  assert.match(detail(operators, '陈千语'), /点剑时，追加伤害与本次斩锋叠层的先后待实测/);
  assert.match(detail(gearSets, '长息'), /自身增幅能否使其他队友获得长息收益，仍待实测/);
  assert.match(detail(weapons, '唤月'), /同次奔霆.*仍?待实测/);
  assert.match(detail(operators, '意志·诀'), /这套配置记录旧工作台样例/);
  assert.match(detail(operators, '明河'), /2S／\(S＋300\)/);
  assert.match(detail(operators, '管理员'), /推断.*队友击碎时按管理员面板/);
  assert.match(detail(gearSets, '生物辅助'), /受到伤害为原伤害的 82\.85004%.*等效减免 17\.14996%/);
  assert.match(detail(gearSets, '纾难'), /受到伤害为原伤害的 82\.23684%.*等效减免 17\.76316%/);
  assert.match(detail(workbenchUi, '增加排轴组'), /达到 5 组时按钮禁用/);
  assert.match(detail(workbenchUi, '减少排轴组'), /剩 2 组时按钮禁用/);
});
