const LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'M1', 'M2', 'M3'];
const OPERATOR_LIBRARY = 'def.operator-editor.library.v1';

// AKEData exports the skill page's ordered display rows alongside the blackboard.
const DISPLAY_ROW = {
  chr_0002_endminm_attack1: { atk_scale: 0 },
  chr_0002_endminm_attack3: { display_atk_scale: 0 },
  chr_0023_antal_attack1: { atk_scale: 0 },
  chr_0023_antal_plunging_attack_end: { atk_scale: 0 },
  chr_0006_wolfgd_ultimate_skill: { atk_scale: 0 },
  chr_0007_ikut_combo_skill: { display_atk_scale: 0 },
  chr_0009_azrila_combo_skill: { atk_scale: 0 },
  chr_0019_karin_normal_skill: { atk_scale: 0 },
  chr_0019_karin_combo_skill: { atk_scale: 0 },
  chr_0020_meurs_combo_skill: { atk_scale: 0, atk_scale_1: 1 },
  chr_0020_meurs_ultimate_skill: { atk_scale: 0, atk_scale_1: 2, atk_scale_2: 4 },
  chr_0021_whiten_ultimate_skill: { atk_scale: 0 },
  chr_0024_deepfin_normal_skill: { atk_scale: 0 },
  chr_0002_endminm_ultimate_skill: { atk_scale: 0, originum_ult_break_scale: 1 },
  chr_0007_ikut_normal_skill: { atk_scale: 0, atk_scale2: 3 },
  chr_0015_lifeng_power_attack: { atk_scale: 0 },
  chr_0015_lifeng_plunging_attack_end: { atk_scale: 0 },
  chr_0016_laevat_normal_skill: { atk_scale: 0, atk_scale_2: 2 },
  chr_0016_laevat_normal_skill_during_ult: { atk_scale: 0, atk_scale_2: 2 },
  chr_0017_yvonne_combo_skill: { atk_scale_tick: 2, atk_scale_boom: 3 },
  chr_0017_yvonne_normal_skill: { atk_scale: 0, atk_scale2: 1, atk_scale_layer: 2 },
  chr_0017_yvonne_ultimate_skill: { atk_scale1: 1, atk_scale2: 2, atk_scale_extra: 3 },
  chr_0021_whiten_combo_skill: { atk_scale: 0, atk_scale2: 1 },
  chr_0021_whiten_power_attack: { atk_scale: 0 },
  chr_0021_whiten_plunging_attack_end: { atk_scale: 0 },
  chr_0022_bounda_normal_skill: { atk_scale: 0 },
  chr_0022_bounda_ultimate_skill: { boom_up: 5 },
  chr_0024_deepfin_combo_skill: { atk_scale_display: 0, atk_scale_display_ex: 2 },
  chr_0026_lastrite_combo_skill: { atk_scale: 0, atk_scale2: 1, atk_scale3: 3 },
  chr_0028_wulfa_normal_skill: { atk_scale_1: 0 },
  chr_0028_wulfa_combo_3_skill: { atk_scale_s: 0, damage_add: 1 },
  chr_0029_pograni_combo_skill: { atk_scale: 0, atk_scale2: 3 },
  chr_0032_lizhiyan_combo_skill: { atk_scale_touch: 0, atk_scale_boom: 8 },
  chr_0032_lizhiyan_ultimate_skill: { atk_scale: 0, display_atk_scale_laser: 4, display_atk_scale_laser_will: 5 },
  chr_0032_lizhiyan_ultimate_skill2: { atk_scale: 0, atk_scale_will: 1 },
  chr_0033_camille_combo_skill_2: { display_atk_scale_2: 0 },
  chr_0033_camille_normal_skill: { atk_scale: 0 },
  chr_0034_typhoea_floating_attack1: { atk_scale_base: 0 },
  chr_0034_typhoea_floating_attack5: { atk_scale_base: 0 },
  chr_0034_typhoea_ultimate_skillfloating: { atk_scale_main: 0, atk_scale_outer: 2, atk_scale_center: 3 },
};

function hit(skill, field, name, { element, type, levelSourceType, factor = 1, rateBonus } = {}) {
  return { skill, field, name, element, type, levelSourceType, factor, rateBonus };
}

function hitSeries(count, skill, field, name, options) {
  return Array.from({ length: count }, (_, index) => hit(skill, field, name + (index + 1), options));
}

function displayCoefficient(skillId, row, field) {
  const index = DISPLAY_ROW[skillId]?.[field];
  const displayed = row?.subDescDataList?.[index]?.desc?.trim();
  const match = /^(\d+(?:\.\d+)?)%$/.exec(displayed ?? '');
  if (!match) throw new Error('Missing displayed damage coefficient ' + skillId + '.' + field + ' at level ' + row?.level);
  const value = Number(match[1]) / 100;
  const raw = row.blackboard.find(({ key }) => key === field)?.value;
  if (!Number.isFinite(raw) || Math.abs(raw - value) > 0.00501) {
    throw new Error('Displayed damage coefficient disagrees with patch ' + skillId + '.' + field + ' at level ' + row.level);
  }
  return value;
}

function makeLevels(patches, rawId, specification) {
  const skillId = rawId + '_' + specification.skill;
  const rows = patches[skillId]?.SkillPatchDataBundle;
  if (rows?.length !== LEVELS.length) throw new Error('Missing twelve audited skill levels for ' + skillId);

  const result = {};
  for (const row of rows) {
    const label = LEVELS[row.level - 1];
    if (!label || Object.hasOwn(result, label)) throw new Error('Duplicate or invalid level on ' + skillId);
    const multiplier = displayCoefficient(skillId, row, specification.field);
    let rate = 0;
    if (specification.rateBonus) {
      const bonusId = rawId + '_' + specification.rateBonus.skill;
      const bonusRow = patches[bonusId]?.SkillPatchDataBundle.find(({ level }) => level === row.level);
      rate = displayCoefficient(bonusId, bonusRow, specification.rateBonus.field);
    }
    result[label] = Number((multiplier * specification.factor * (1 + rate)).toFixed(8));
  }
  return result;
}

export function applyBasicAttackCorrections(archive, skillPatchTable) {
  const operators = new Map(Object.values(archive.storage.local[OPERATOR_LIBRARY]).map(operator => [operator.name, operator]));
  const antal = operators.get('安塔尔').skills;
  const attack = antal['skill-A-1'];
  attack.hitMeta.hit1.levels = makeLevels(skillPatchTable, 'chr_0023_antal', hit('attack1', 'atk_scale'));
  delete attack.hitMeta.hit5;
  attack.hitCount = Object.keys(attack.hitMeta).length;
  const drop = antal['skill-A-3'];
  const dropHit = Object.values(drop.hitMeta)[0];
  dropHit.displayName = '下落命中';
  dropHit.levels = makeLevels(skillPatchTable, 'chr_0023_antal', hit('plunging_attack_end', 'atk_scale'));
  const admin = operators.get('管理员').skills['skill-A-1'];
  admin.hitMeta.hit1.levels = makeLevels(skillPatchTable, 'chr_0002_endminm', hit('attack1', 'atk_scale'));
  admin.hitMeta.hit3.levels = makeLevels(skillPatchTable, 'chr_0002_endminm', hit('attack3', 'display_atk_scale'));

  const typhoea = operators.get('提弗洛斯').skills;
  const early = makeLevels(skillPatchTable, 'chr_0034_typhoea', hit('floating_attack1', 'atk_scale_base'));
  const heavy = makeLevels(skillPatchTable, 'chr_0034_typhoea', hit('floating_attack5', 'atk_scale_base'));
  for (const [key, levels] of [['skill-A-2', [early, early, early, early, heavy]],
    ['skill-A-5', [early]], ['skill-A-6', [heavy]]]) {
    Object.values(typhoea[key].hitMeta).forEach((entry, index) => {
      entry.levelSourceType = 'B';
      entry.levels = levels[index];
    });
  }
}

/**
 * Add verified skill stages to a complete Share Data archive in place.
 * Keeps old button IDs and applies confirmed corrections to their damage data.
 * Returns the added actions, corrected actions, notes, and extra-hit effects.
 */
export function applyLegacySkillStages(archive, skillPatchTable) {
  const library = archive?.storage?.local?.[OPERATOR_LIBRARY];
  if (archive?.type !== 'def.localdata.archive.v1' || !library || !skillPatchTable) {
    throw new Error('Expected a full Share Data archive and SkillPatchTable');
  }
  const operators = new Map(Object.values(library).map((operator) => [operator.name, operator]));
  const changes = [];

  function edit(name, rawId, apply) {
    const operator = operators.get(name);
    if (!operator?.skills) throw new Error('Missing audited operator in Share Data: ' + name);
    const { skills } = operator;
    const added = [];
    const annotated = [];
    const corrected = [];
    const addedBuffs = [];

    function annotate(key, description) {
      const target = skills[key];
      if (!target) throw new Error('Missing legacy button ' + name + ' ' + key);
      const current = target.description?.trim();
      if (current?.includes(description)) return;
      target.description = current ? current + '\n' + description : description;
      annotated.push({ key, name: target.displayName });
    }

    function describeCorrection(oldDescription, description) {
      return '旧值：' + oldDescription + '（2026-11-28 按 1.7.2 原表改正）。' + description;
    }

    function makeSkill(key, displayName, description, specifications, iconKey) {
      const match = /^skill-([ABEQ])-\d+$/.exec(key);
      if (!match) throw new Error('Invalid skill key ' + key);
      const [, buttonType] = match;
      const icon = iconKey ? skills[iconKey] : Object.values(skills).find((skill) => skill.buttonType === buttonType);
      const hitMeta = Object.fromEntries(specifications.map((specification, index) => [
        'hit' + (index + 1),
        {
          displayName: specification.name,
          element: specification.element || operator.element,
          skillType: specification.type || buttonType,
          ...(specification.levelSourceType ? { levelSourceType: specification.levelSourceType } : {}),
          levels: makeLevels(skillPatchTable, rawId, specification),
        },
      ]));
      return { displayName, description, buttonType, iconUrl: icon?.iconUrl || '', hitCount: specifications.length, hitMeta };
    }

    function add(key, displayName, description, specifications, iconKey) {
      const skill = makeSkill(key, displayName, description, specifications, iconKey);
      if (skills[key]) {
        if (JSON.stringify(skills[key]) === JSON.stringify(skill)) return;
        throw new Error('Refusing to overwrite an existing button: ' + name + ' ' + key);
      }
      skills[key] = skill;
      added.push({ key, name: displayName });
    }

    function replace(key, displayName, oldDescription, description, specifications) {
      const previous = skills[key];
      if (!previous) throw new Error('Missing audited legacy skill ' + name + ' ' + key);
      const correction = describeCorrection(oldDescription, description);
      const commentary = previous.description?.trim();
      const nextDescription = commentary?.includes(correction)
        ? commentary
        : [commentary, correction].filter(Boolean).join('\n');
      const next = { ...previous, ...makeSkill(key, displayName, nextDescription, specifications, key) };
      if (JSON.stringify(previous) === JSON.stringify(next)) return;
      skills[key] = next;
      corrected.push({ key, name: displayName });
    }

    function addExtraHit(key, name, description, specification, attackOrder, damageType, skillType = 'Q') {
      const levels = makeLevels(skillPatchTable, rawId, specification);
      const effects = operator.buffs?.skill?.effects;
      if (!effects) throw new Error('Missing skill Buff library for ' + operator.name);
      const extraHitConfig = {
        key, damageType, skillType, baseMultiplier: levels.M3, imbalanceValue: 0, cooldownSeconds: 0,
        trigger: 'normalAttack', formulaMode: 'inherited', sourceSkillLevelType: 'Q', levels, attackOrder,
      };
      const effect = {
        schemaVersion: 2, effectId: key, effectKind: 'extraHit', name, type: '', category: 'countable',
        maxStacks: attackOrder === 'rain' ? 4 : 1, valueMode: 'fixed', description, extraHitConfig,
      };
      if (effects[key]) {
        if (JSON.stringify(effects[key]) === JSON.stringify(effect)) return;
        throw new Error('Refusing to overwrite an existing Buff: ' + operator.name + ' ' + key);
      }
      effects[key] = effect;
      addedBuffs.push({ key, name });
    }

    apply({ add, annotate, replace, addExtraHit, describeCorrection, skills });
    if (added.length || annotated.length || corrected.length || addedBuffs.length) {
      changes.push({ name, added, annotated, corrected, addedBuffs });
    }
  }

  edit('艾尔黛拉', 'chr_0025_ardelia', ({ annotate }) => {
    annotate('skill-E-1', '一次连携技。火山云先直接命中目标，再延迟爆炸波及周围其他敌人。单目标排轴按实际受击段计算。');
    annotate('skill-Q-1', '可移动施法持续 3 秒。随机分身的单次命中倍率。每个目标每 0.3 秒最多受击一次，按实际命中次数计算。');
  });

  for (const form of [
    { name: '智识·诀', suffix: '智', condition: '面板智识不低于意志。', laser: 'display_atk_scale_laser', final: 'atk_scale' },
    { name: '意志·诀', suffix: '意', condition: '面板意志高于智识。', laser: 'display_atk_scale_laser_will', final: 'atk_scale_will' },
  ]) {
    edit(form.name, 'chr_0032_lizhiyan', ({ add, annotate, replace, describeCorrection }) => {
      const opening = hit('ultimate_skill', 'atk_scale', '生成破晦阵');
      const openingGuide = form.condition + '终结技一段，100 点能量。阵持续 20 秒。敌人在阵内被主控重击或处决可触发集束，最多两次。选择本场实际触发次数。';
      const oldName = form.suffix === '智' ? '集束打击 360% 与破晦诀明 1440% 都记在 Q 一键' : '集束打击 360% 与破晦诀明 360% 都记在 Q 一键';
      replace('skill-Q-1', '破晦阵·' + form.suffix + '（集束0次）', oldName, openingGuide, [opening]);
      for (const triggers of [1, 2]) {
        add('skill-Q-' + (triggers + 1), '破晦阵·' + form.suffix + '（集束' + triggers + '次）',
          describeCorrection(oldName, openingGuide),
          [opening, hit('ultimate_skill', form.laser, '集束打击合计', { factor: triggers })]);
      }
      add('skill-Q-4', '破晦诀明·' + form.suffix, describeCorrection(oldName, form.condition
        + '在破晦阵内触发两次集束打击后，独立施放终结技二段。二段净能量规则与可按窗口待确认。'),
        [hit('ultimate_skill2', form.final, '破晦诀明')]);
      if (form.suffix === '智') {
        annotate('skill-E-1', '本条含自身战技命中囹圄、提前结束后触发的额外伤害。自然结束时另选自然爆炸结果。');
        add('skill-E-2', '应龙四式·智（自然爆炸）', '自然结束结果：囹圄持续 4 秒后自动爆炸。自身战技在这期间命中囹圄时改选含额外伤害的结果。',
          [hit('combo_skill', 'atk_scale_touch', '初始命中'), hit('combo_skill', 'atk_scale_boom', '自动爆炸')]);
      } else {
        annotate('skill-E-1', '囹圄持续 6 秒，结束时分身自动攻击和爆炸。意志提供的额外脆弱依自身面板计算。');
      }
    });
  }

  edit('艾维文娜', 'chr_0012_avywen', ({ annotate }) => {
    annotate('skill-B-1', '100 技力。一次战技造成旋风并召回所有存续雷枪。召回路径穿过敌人才命中，普通、强雷枪是同次战技的条件伤害。');
  });

  edit('别礼', 'chr_0026_lastrite', ({ add, annotate }) => {
    annotate('skill-B-1', '施放战技后 15 秒内，主控干员下一次重击会触发幻影追击。');
    annotate('skill-E-1', '旧整套只列冰刺与斩击基数。计算消耗附着后的伤害时，按实际层数另选完整结果。');
    for (const layers of [3, 4]) {
      add('skill-E-' + (layers - 1), '噬冬·消耗' + layers + '层',
        '目标进入至少 3 层寒冷附着可触发。冰刺和斩击属于一次施放，附着额外倍率按实际消耗层数计算。',
        [
          hit('combo_skill', 'atk_scale', '冰刺'),
          hit('combo_skill', 'atk_scale2', '斩击基础'),
          hit('combo_skill', 'atk_scale3', '消耗附着额外', { factor: layers }),
        ]);
    }
  });

  edit('陈千语', 'chr_0005_chen', ({ annotate }) => {
    annotate('skill-Q-1', '70 点终结技能量。游戏技能说明为自动完成七斩。这条历史聚合保留原有斩击与终击口径。');
  });


  edit('弧光', 'chr_0007_ikut', ({ add, replace, describeCorrection }) => {
    const slashes = hitSeries(2, 'normal_skill', 'atk_scale', '物理斩击', { element: 'physical' });
    const oldB = 'M3 101%＋405%，两段均算电磁';
    replace('skill-B-1', '疾风迅雷·无导电', oldB,
      '100 技力。目标没有导电时，自动两次物理斩击。', slashes);
    add('skill-B-2', '疾风迅雷·消耗导电', describeCorrection(oldB,
      '100 技力。两次自动物理斩击并消耗导电，追加一次电磁攻击，M3 返还 40 技力。'),
      [...slashes, hit('normal_skill', 'atk_scale2', '导电追加攻击', { element: 'electric' })]);
    replace('skill-E-1', '鸣雷', 'M3 117% 单斩、元素电磁',
      '目标进入导电状态或导电被消耗后可发动。同次连携为多次物理斩击，按展示合计倍率计算。',
      [hit('combo_skill', 'display_atk_scale', '物理斩击合计', { element: 'physical' })]);
  });


  edit('余烬', 'chr_0009_azrila', ({ replace }) => {
    replace('skill-E-1', '前线援护', '伤害元素为灼热',
      '主控受击后可发动，重砸造成物理伤害并治疗主控。',
      [hit('combo_skill', 'atk_scale', '重砸伤害', { element: 'physical' })]);
  });


  edit('秋栗', 'chr_0019_karin', ({ annotate, replace }) => {
    replace('skill-B-1', '热情迸发', '伤害元素为物理',
      '100 技力，向前挥斩，造成灼热伤害并施加灼热附着。',
      [hit('normal_skill', 'atk_scale', '灼热挥斩', { element: 'fire' })]);
    replace('skill-E-1', '快闪冲击', 'M3 只录 180% 一次，元素为灼热',
      '一次连携自动来回两次物理突刺，展示倍率为每段，M3 每段恢复 7.5 技力。',
      hitSeries(2, 'combo_skill', 'atk_scale', '物理突刺', { element: 'physical' }));
    annotate('skill-Q-1', '120 点终结技能量。同次施放自动发射三枚集结信号弹，只回复技力。');
  });


  edit('卡契尔', 'chr_0020_meurs', ({ annotate, replace }) => {
    annotate('skill-B-1', '立盾期间受到攻击才触发反击。');
    replace('skill-E-1', '即时压制', 'M3 只录第一击 55%',
      '一次连携包含两个展示伤害段，触发后两段自动命中。',
      [hit('combo_skill', 'atk_scale', '第一击'), hit('combo_skill', 'atk_scale_1', '第二击')]);
    replace('skill-Q-1', '教科书式猛攻', 'M3 只录第一斩和猛砸 200%＋400%',
      '80 点终结技能量，自动斩击两次后猛砸。',
      [
        hit('ultimate_skill', 'atk_scale', '第一斩'),
        hit('ultimate_skill', 'atk_scale_1', '第二斩'),
        hit('ultimate_skill', 'atk_scale_2', '向下猛砸'),
      ]);
  });


  edit('埃特拉', 'chr_0021_whiten', ({ add, replace, describeCorrection }) => {
    const oldE = 'M3 360%＋630% 两段均算寒冷';
    replace('skill-E-1', '失真·非冻结目标', oldE,
      '敌人进入冻结后可发动，对实际命中的非冻结目标使用这一物理总倍率。',
      [hit('combo_skill', 'atk_scale', '非冻结目标总伤害', { element: 'physical' })]);
    add('skill-E-2', '失真·冻结目标', describeCorrection(oldE,
      '与非冻结结果互斥。命中冻结目标时使用这一物理总倍率，并施加物理脆弱。'),
      [hit('combo_skill', 'atk_scale2', '冻结目标总伤害', { element: 'physical' })]);
    replace('skill-Q-1', '震音', '伤害元素为寒冷',
      '70 点终结技能量。一次物理下砸，敌人处于物理脆弱时会被强制击飞。',
      [hit('ultimate_skill', 'atk_scale', '下砸伤害', { element: 'physical' })]);
    replace('skill-A-2', '下落攻击', '名称为处决，M3 180% 数值实际对应下落',
      '在空中按普通攻击，落地后命中附近敌人。', [hit('plunging_attack_end', 'atk_scale', '下落命中')]);
    add('skill-A-3', '处决攻击', describeCorrection('处决名称绑定在 180% 的下落攻击上',
      '在失衡敌人附近按普通攻击，使用独立处决倍率。'), [hit('power_attack', 'atk_scale', '处决命中')]);
  });

  edit('萤石', 'chr_0022_bounda', ({ add, annotate }) => {
    annotate('skill-Q-1', '一次终结技自动四段射击。命中已黏附炸弹的目标会提前引爆战技炸弹。');
    add('skill-B-2', '小惊喜·巅峰闹剧引爆', '已黏在敌人身上的战技炸弹被 Q 提前引爆，伤害提高 30%，归战技伤害。同一枚炸弹只选一个结果。',
      [hit('normal_skill', 'atk_scale', '提前引爆炸弹伤害', { rateBonus: { skill: 'ultimate_skill', field: 'boom_up' } })]);
  });

  edit('安塔尔', 'chr_0023_antal', ({ add }) => {
    add('skill-Q-1', '超频时刻', '100 点终结技能量。给予全队电磁与灼热增幅，持续 12 秒。本次施放没有直接伤害。',
      [], 'skill-B-1');
  });


  edit('阿列什', 'chr_0024_deepfin', ({ add, replace, describeCorrection }) => {
    replace('skill-B-1', '非常规路亚', '伤害元素为寒冷',
      '100 技力，以冰块砸击造成物理伤害。命中寒冷附着时消耗附着并冻结。',
      [hit('normal_skill', 'atk_scale', '冰块砸击', { element: 'physical' })]);
    const oldE = 'M3 300%＋480% 合列一招，伤害元素为寒冷';
    replace('skill-E-1', '凿孔底钓术·普通', oldE,
      '钓到普通鱼时使用，按展示页物理总倍率计算。',
      [hit('combo_skill', 'atk_scale_display', '普通垂钓总伤害', { element: 'physical' })]);
    add('skill-E-2', '凿孔底钓术·珍鳞', describeCorrection(oldE,
      '与普通结果互斥，基础概率 10%。钓到珍鳞时额外回复技力，按展示页物理总倍率计算。'),
      [hit('combo_skill', 'atk_scale_display_ex', '珍鳞总伤害', { element: 'physical' })]);
  });

  edit('管理员', 'chr_0002_endminm', ({ add, annotate }) => {
    annotate('skill-E-1', '施放伤害并封印目标。后来由物理异常或破防击碎结晶的伤害在后续动作触发。');
    add('skill-Q-2', '轰击序列·击碎已有结晶', '80 点终结技能量。目标已有源石结晶时，轰击后自动引爆。与无结晶版本互斥。',
      [hit('ultimate_skill', 'atk_scale', '轰击伤害'), hit('ultimate_skill', 'originum_ult_break_scale', '击碎结晶额外伤害')]);
  });

  edit('骏卫', 'chr_0029_pograni', ({ add, annotate }) => {
    annotate('skill-E-1', '本条是消耗 3 层破防的三斩结果。按实际消耗层数选择一条盈月邀击。');
    annotate('skill-E-2', '本条是消耗 4 层破防的结果，第三斩替换为强化一击。');
    add('skill-E-3', '盈月邀击·消耗1层', '目标因猛击或碎甲消耗破防后可发动。最高消耗 1 层时仅打第一斩。',
      [hit('combo_skill', 'atk_scale', '第一斩')]);
    add('skill-E-4', '盈月邀击·消耗2层', '最高消耗 2 层时一次发动两斩，与其它层数结果互斥。',
      [hit('combo_skill', 'atk_scale', '第一斩'), hit('combo_skill', 'atk_scale2', '第二斩')]);
    annotate('skill-Q-1', '进军是 Q 的初始伤害，产生 5 点铁誓，持续 30 秒。');
    annotate('skill-Q-2', '铁誓期内物理异常或骏卫连携命中时自动袭扰，消耗 1 点铁誓。');
    annotate('skill-Q-3', '这条是盾卫决胜伤害。只在最后一枚铁誓被消耗时替代袭扰。');
  });


  edit('卡缪', 'chr_0033_camille', ({ add, annotate, describeCorrection }) => {
    annotate('skill-E-2', describeCorrection('追猎在 E 槽', '保留旧排轴读取。新版通过 B 施放，按连携伤害，两种记录只用一条。'));
    annotate('skill-B-1', '本条含血翼爆裂，爆裂须连携命中仍由血翼盘桓的目标。未触发爆裂时用初击结果。');
    add('skill-B-2', '追猎', describeCorrection('追猎在 E 槽',
      '施放猩红坠雨后 15 秒内，下一次战技被替换为追猎。0 技力，通过 B 施放，按展示页总倍率计作连携伤害。'),
      [hit('combo_skill_2', 'display_atk_scale_2', '追猎总伤害', { type: 'E' })], 'skill-E-2');
    add('skill-B-3', '驱火焚影·未触发爆裂', '100 技力，召唤血翼。未发生后续连携命中血翼盘桓目标的情况，使用初击结果。',
      [hit('normal_skill', 'atk_scale', '血翼初击')]);
  });

  edit('莱万汀', 'chr_0016_laevat', ({ add, annotate }) => {
    annotate('skill-B-1', '含拥有 4 层熔火时的自动追加。持续伤害字段使用展示页每段倍率。');
    annotate('skill-B-2', '黄昏强化，原记录含拥有 4 层熔火才有的追加攻击。');
    add('skill-B-3', '焚灭·未满熔火', '100 技力。施放前少于 4 层熔火时，初次爆炸与持续伤害自动进行。持续伤害字段使用展示页每段倍率。',
      [hit('normal_skill', 'atk_scale', '初次爆炸'), hit('normal_skill', 'atk_scale_2', '持续伤害（每段）')]);
    add('skill-B-4', '焚灭·黄昏未满熔火', '100 技力。黄昏期间且施放前少于 4 层熔火，使用展示的两段倍率。',
      [hit('normal_skill_during_ult', 'atk_scale', '强化第一段'), hit('normal_skill_during_ult', 'atk_scale_2', '强化第二段')]);
  });


  edit('狼卫', 'chr_0006_wolfgd', ({ replace }) => {
    replace('skill-Q-1', '狼之怒', 'M3 五击各 32%，取成了 L1，每级未完整覆盖',
      '90 点终结技能量。同次自动五击，逐级采用展示页每段倍率。',
      hitSeries(5, 'ultimate_skill', 'atk_scale', '灼热射击', { element: 'fire' }));
  });

  edit('黎风', 'chr_0015_lifeng', ({ add }) => {
    add('skill-A-2', '处决攻击', '在失衡敌人附近按普通攻击。', [hit('power_attack', 'atk_scale', '处决命中')]);
    add('skill-A-3', '下落攻击', '空中使用普通攻击会下落并打击附近敌人。', [hit('plunging_attack_end', 'atk_scale', '下落命中')]);
  });


  edit('梨诺', 'chr_0035_liino', ({ add, annotate, describeCorrection }) => {
    annotate('skill-B-1', '旧聚合计入起手与一次自动追加。演唱 60 秒内，有敌人时每 10 秒追加一次。');
    annotate('skill-Q-1', '旧聚合计入舞台焰火与华彩爆点。高歌持续 15 秒，歌声每 1.5 秒自动结算。');
    add('skill-B-2', '姿态中止', describeCorrection('缺少独立终止按钮',
      '处于演唱或高歌姿态时可再按 B，0 技力，无直接伤害。提前结束姿态时不触发自然结束效果。'),
      []);
  });


  edit('洛茜', 'chr_0028_wulfa', ({ add, annotate, replace, describeCorrection }) => {
    annotate('skill-B-1', '两击为同次施放，狼之珀只在目标原先已有破防时自动出现。');
    add('skill-B-2', '血红之影·无破防', '100 技力。目标原先没有破防时，战技仅造成一次物理伤害。',
      [hit('normal_skill', 'atk_scale_1', '物理起手', { element: 'physical' })]);
    annotate('skill-E-1', '目标同时有破防和法术附着时可按一段。二段需要再次施放，精确的衔接时间窗口待确认。');
    replace('skill-E-2', '燎影时刻·二段', 'M3 只录 300% 基础倍率，缺少每层 180% 追加',
      '先施放一段，再施放二段。按本次实际消耗的全部附着层数计算追加倍率，最多四层。精准衔接另施加破防。',
      [hit('combo_3_skill', 'atk_scale_s', '二段基础伤害', { element: 'physical' })]);
    add('skill-E-3', '燎影时刻·消耗附着（每层）', describeCorrection('二段缺少每层追加倍率',
      '这是二段按消耗附着层数读取的逐级追加系数。有效施放仍是二段。'),
      [hit('combo_3_skill', 'damage_add', '每层附着额外倍率', { element: 'physical' })]);
  });

  edit('弭弗', 'chr_0031_mifu', ({ annotate }) => {
    annotate('skill-B-1', '断云消耗 100 技力并返还 50，随后战技暂时替换为追形。');
    annotate('skill-B-2', '追形消耗 50 技力，由断云、拳出无悔或绝心开放。末拳猛击消耗至少 3 层破防时开放开天。');
    annotate('skill-B-3', '开天消耗 50 技力，需追形末拳猛击消耗至少 3 层破防。官方伤害类别为猛击，保留本条历史倍率。');
  });

  edit('昼雪', 'chr_0014_aurora', ({ annotate }) => {
    annotate('skill-Q-1', '80 点终结技能量。初始爆炸后生成持续 5 秒的冰雪地带，每 0.5 秒结算，展示页另列持续伤害的每次倍率。');
  });

  edit('汤汤', 'chr_0027_tangtang', ({ annotate }) => {
    annotate('skill-Q-1', '4 秒内自然演化结束的结果。');
    for (const key of ['skill-Q-2', 'skill-Q-3', 'skill-Q-4']) {
      annotate(key, '在 4 秒图形内由当前主控的下落攻击提前降下巨浪。这个结果只放一次 Q，原全程持续伤害的聚合值保留。');
    }
  });


  edit('提弗洛斯', 'chr_0034_typhoea', ({ add, annotate, replace, addExtraHit, skills }) => {
    annotate('skill-A-2', '历史聚合一次录入全部五次空中射击。分别排轴时可选择实际单次空中射击。');
    replace('skill-Q-1', '冰山呼告', 'M3 强力箭 300% 和后续四轮 75%、末轮 200% 箭雨合在 Q',
      '200 点终结技能量。发出强力箭并进入浮空。后续五次普攻需要命中才触发箭雨，通过额外 hit Buff 读取。',
      [hit('ultimate_skillfloating', 'atk_scale_main', '强力箭爆炸')]);
    const early = hit('floating_attack1', 'atk_scale_base', '空中普攻');
    const fifth = hit('floating_attack5', 'atk_scale_base', '空中重击');
    if (!skills['skill-A-5']) add('skill-A-5', '浮空普攻·第1～4次（单次）', '浮空中的前四次实际 A，单次使用本条。持有猎矢时的自然爆发按状态触发。',
      [early], 'skill-A-2');
    if (!skills['skill-A-6']) add('skill-A-6', '浮空普攻·第5次', '浮空中第五次实际 A。主控的第五次同时为重击和强化射击，无需消耗猎矢。',
      [fifth], 'skill-A-2');
    addExtraHit('iceberg-arrow-rain', '冰山呼告·箭雨',
      '冰山呼告后，前四次空中普攻命中时各触发一轮。以终结技等级读取每轮自然伤害。',
      hit('ultimate_skillfloating', 'atk_scale_outer', '常规箭雨'), 'rain', 'nature');
    addExtraHit('iceberg-final-arrow-rain', '冰山呼告·强化箭雨',
      '冰山呼告后，第五次空中普攻命中时触发。以终结技等级读取强化箭雨的自然伤害。',
      hit('ultimate_skillfloating', 'atk_scale_center', '强化箭雨'), 'finalRain', 'nature');
  });


  edit('伊冯', 'chr_0017_yvonne', ({ add, annotate, replace, addExtraHit, describeCorrection }) => {
    annotate('skill-B-1', '旧聚合含基础、冻结与一层附着追加。按照消耗层数只选一条完整结果。');
    const base = hit('normal_skill', 'atk_scale', '制冷弹基础爆炸');
    add('skill-B-2', '冰冰弹·β型（未消耗附着）', '100 技力。没有可消耗的寒冷或自然附着时，只计基础爆炸。', [base]);
    for (const layers of [2, 3, 4]) {
      add('skill-B-' + (layers + 1), '冰冰弹·β型（消耗' + layers + '层）',
        '100 技力。目标有足够的寒冷或自然附着时消耗并强制施加冻结。按实际消耗层数只选一个结果。',
        [
          base,
          hit('normal_skill', 'atk_scale2', '施加冻结伤害'),
          hit('normal_skill', 'atk_scale_layer', '消耗附着额外', { factor: layers }),
        ]);
    }
    replace('skill-E-1', '速冻仔·υ37', 'M3 只有一次 100% 能量波和 200% 自爆',
      '一次连携后自动释放能量，每 0.75 秒一轮、持续 3 秒、共四轮，随后自爆。',
      [...hitSeries(4, 'combo_skill', 'atk_scale_tick', '能量攻击'), hit('combo_skill', 'atk_scale_boom', '自爆')]);
    replace('skill-Q-1', '冷冻射手', 'M3 将后续的 20% 强化普攻、300% 最后重击和 600% 冻结追加放在开态',
      '220 点终结技能量。部署小嘀嗒并切换为主控，持续 7 秒。开态本身无直接伤害，随后可用两条强化 A。',
      []);
    add('skill-A-4', '冷冻射手·强化普攻（单次）', describeCorrection('强化普攻伤害放在 Q 开态里',
      '实际按 A，在冷冻射手 7 秒内取终结技等级的展示普通攻击倍率。强化普攻替换原普攻。'),
      [hit('ultimate_skill', 'atk_scale1', '强化普攻伤害', { type: 'A', levelSourceType: 'Q' })]);
    add('skill-A-5', '冷冻射手·最后重击', describeCorrection('最后重击和冻结追加放在 Q 开态里',
      '冷冻射手即将结束时的最后一次强力攻击。若目标冻结，可在此击附上相应的额外 hit Buff。'),
      [hit('ultimate_skill', 'atk_scale2', '结束前最后重击', { type: 'A', levelSourceType: 'Q' })]);
    addExtraHit('cold-shooter-frozen-finisher', '冷冻射手·冻结追加',
      '终结技期间最后重击命中冻结目标时触发并消耗冻结。此附加命中使用终结技等级，与最后重击在同一 A 动作内。',
      hit('ultimate_skill', 'atk_scale_extra', '冻结追加'), 'frozenFinisher', 'ice', 'A');
  });

  edit('庄方宜', 'chr_0030_zhuangfy', ({ annotate }) => {
    annotate('skill-B-1', '本条按旧用户口径记录六倍末击。青霆剑的参与数量与导电增幅随实际状态变化。');
    annotate('skill-B-2', '天理合真时的旧末击条目。状态内首次战技免技力且不消耗导电，存在目标时生成三柄青霆剑。');
  });

  applyBasicAttackCorrections(archive, skillPatchTable);
  return changes;
}
