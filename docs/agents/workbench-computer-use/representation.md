# 解包数据与工作台按钮怎么对应

同一条效果只写一份，人和 Agent 从同一行查公式、条件、对象和按钮。依据顺序为 **AKEData 解包原表 ＞ UP 主攻略 ＞ 工作台 Buff 选项**。先从解包数据提取可结算事实，原表未讲清的打法和时点查有出处的攻略。核对完按下面的列记录。

| 效果和原键 | 条件 | 持续和层数 | 对象 | 乘区 | 工作台 |
| --- | --- | --- | --- | --- | --- |
| 写结算值、档位或公式，后缀列原表键名 | 写施放、命中、状态、潜能等前置 | 持续秒数、叠层上限、刷新/独立时长 | 标明给自己、队伍、其他队友、敌人或其中某次命中 | 例如攻击、伤害加成、易伤、脆弱、增幅、单次额外伤害 | 卡名与分类、匹配档、已有机制或待确认 |

## 解包表述和按钮表述

| 解包怎么写 | 工作台怎么写 |
| --- | --- |
| `CharGrowthTable.skillGroupMap` 连接技能组、技能 ID、形态条件和 I18n 说明。 `SkillPatchTable.SkillPatchDataBundle` 按等级给 `blackboard` 和 `subDescDataList`。后者经常已经把多次命中折成对外显示的总倍率。 | 先确定 A/B/E/Q 和本次命中，写成技能按钮及 Hit。独立动作单列一张卡，纸面只有总倍率就按展示合计。等级驱动的 Buff 用 `levelSourceSkill` 与 `levels` 指向实际技能等级，也可按版面列定值。 |
| `CharGrowthTable.talentNodeMap` 关联突破阶段，再到 `PotentialTalentEffectTable`。 `attachBuff`、`attachSkill` 给效果 ID 和其初值，典型值在 `blackboard` 的倍率、时长和层上限，对象与触发也可能写在本地化描述或执行数据里。 | 记录 `category`。待手挂用 `condition`，层数用 `countable` 和 `maxStacks`，常驻对应面板或 `passive`。标明实际应用来源，例如 `ownerCharacterId`、`ownerBuffDomain`、`ownerBuffGroup`，以区分同名效果来自哪名干员、武器或套装。 |
| `PotentialTalentEffectTable.attrModifier` 修改属性。 `skillBbModifier` 定位技能字段，内部 `modifyType` 1 为加、2 为乘、3 为设。 `skillParamModifier` 改冷却、技力、能量等参数，按目标字段与该项运算核对。潜能也能用 `attachBuff` 添加新条件。 | 保留基础和对应潜能档，写清是替代还是增量。互斥用 `alternativeGroup`、`alternativePriority`。已有精准落点可用 `manualEffects` 指定字段和 add/multiply/set。角色实到潜能才选该卡。存在描述时先核它是否对伤害有影响。 |
| 武器基础条目 `WeaponBasicTable.weaponSkillList` 指各技能， `SkillPatchTable` 中对应行区分档位。字段可能各自有触发、持续和受益范围。 | 常驻属性随武器技能档进入面板。第三条有常驻和条件时分开。相同来源的两种条件各用对应卡，分别记录目标、持续和同名互斥。 |
| `EquipSuitTable` 给套装、所需件数和技能 ID。由 `SkillPatchTable` 查三件套的常驻属性与条件效果，由 `EquipTable.displayAttrModifiers` 查装备词条和强化档。 | 配好件数和词条后核常驻面板。触发加成从装备页挂佩戴者的三件套卡，伤害独立增加时挂额外命中。 |
| I18n 段落用 `{键:格式}`，也可能有 `1+键` 等表达。 `0%` 是渲染格式，原值 `0.12` 是 12%。 `poise` 一般是失衡，字段名和单位都要看出处。执行图里的动画、选区坐标、事件注册、单次触发开关和临时变量通常只是实现细节。 | `effectKind: modifier` 使用 `type` 进入正确乘区，`valueMode: derived` 用 `derivedValue.source/perPointValue` 表达按实际属性线性变化。 `effectKind: extraHit` 用 `extraHitConfig` 写属性、技能类别、倍率、失衡、触发类型和必要的来源；单段对象可用已选 Buff 的 `target`。 |

伤害加成如 `electricDmgBonus`，增幅用 `*Amplify`，易伤用 `*Fragile`，脆弱用 `*Vulnerability`。抗性改变属于抗性区。区分“效果从谁来”和“哪次伤害受益”。例如特导快照的来源是明河，受益对象却是命中目标的物理或法术攻击。 `CandidateBuff` 描述候选卡，挂到动作后保存 `SkillButtonBuff`、该动作的层数和命中目标。卡名、描述、声明的触发类型都需要用报表确认是否真入账。[候选模型](../../../src/core/domain/buff.ts) · [已选模型](../../../src/types/storage.ts) · [乘区登记](../../../src/core/domain/buffTypeRegistry.ts)

## 三档映射

| 档位 | 怎么落实 | 真实例子 |
| --- | --- | --- |
| **原样落实** | 值、对象和条件有明确对应，将结果挂到实际覆盖的命中，层数和潜能按档。 | 唤月施加导电后全队攻击。读取武器当前档的 `atk_up`，用对应武器条件卡，按 20 秒选择覆盖段。[唤月](weapons/唤月.md) |
| **按惯例近似** | 上限卡按实际属性计算，有可调项时用实际值。固定卡只能按上限挂时注明实际值。带 N潜或替代的卡先核潜能。属性决定技能形态时先核面板。 | 意志·诀连携的固定 12% 卡是上限，意志 417 的 M3 零潜实值是 9.2125%；还要确认意志确实大于智识。安塔尔 14% 聚焦要求五潜及同目标满 20 秒。[意志·诀](operators/意志·诀.md) · [安塔尔](operators/安塔尔.md) |
| **说明里记录** | 工作台无法表达条件或事件链时，写下施加者、目标、层数、先后步骤和未计入的范围。缺少精确值保留待核。 | 明河殷雷对旁目标的系数可以手挂，旁目标引爆后再波及其他目标的连锁没有自动重放表示。逐次证据不完整时，保留单目标能核的结算，注明多目标覆盖。[明河](operators/明河.md#天赋与潜能) |

## 最大化落实的建议

1. 优先把消费层数、触发次数、随机结果或命中对象交给使用者。单动作内可用 `countable`、档位卡、额外 Hit 或命中启停。同一张卡的层数填实际有效层数，逐层时间用出手证据判断。
2. 把线性属性项用现有 `derivedValue`，固定基数单独表达。公式有封顶而现有派生卡未体现时，先取实际值或留「按上限」说明。可选分档比把条件写死更容易支持不同配装。
3. 把会单独造成伤害的效果用 `extraHitConfig` 表达，核对是否该吃普攻/战技/连携/终结类的加成。只修改某段时用命中目标。同一效果的替代档保持互斥。
4. 跨角色触发先核谁提供攻击和技艺、谁持有电磁增益、哪个目标吃易伤。用同一伤害明细分别开关单项。已有工作台边界就保留来源算例和面板读值，方便复测。
5. 样例用单条效果和可追溯的原键。正在使用的构建有缺口就记症状与建议。执行状态、自动触发和战斗时钟只列以后可能的补法。

[明河样例](operators/明河.md) · [唤月样例](weapons/唤月.md) · [脉冲式样例](gear-sets/脉冲式.md)
