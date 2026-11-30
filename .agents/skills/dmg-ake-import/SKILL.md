---
name: dmg-ake-import
description: "New AKEData unpacked tables arrived, or operators, weapons, gear or Buffs must be created or corrected from game data. Fetch AKEData, import into the workbench Share Data, audit against the published package, and prepare the data for knowledge-pack generation and release. Use for 新解包、新干员、更新干员资料、拉表数据、修正倍率."
---

# 用解包数据制作工作台资料

管线一的 ①②：发现新解包 → 制作资料。产出交给 `dmg-knowledge-pack` 生成对外拉表资料，再经 `dmg-axis-qc` 质检、`dmg-dual-deploy` 发布。

## 规矩

- 数值和机制以 **AKEData 原表和机制执行数据**为准；UP 主攻略只补打法、配装和实战条件；工作台现有按钮不当依据。
- 特殊机制做成**用户可以手挂的 Buff 或额外伤害段**，不写死自动判断。
- 三条惯例照标：上限值按钮写上限、带「N 潜」的效果只在达到时成立、形态由属性决定。
- 不改用户本地数据；旧排轴靠一键更新的兼容提醒处理差异。

## 步骤

1. **拉原表**：`npm run data:ake-fetch`，记下版本号。详细说明见 [`docs/guides/ake-data-sync.md`](../../../docs/guides/ake-data-sync.md)。
2. **列变更**：和上一次的版本比，列出新增、变化的干员、武器、装备，写进本轮回执。
3. **导入**：`npm run data:ake-import -- <原表目录> <正式ShareData.json> <输出目录>`。要修正特定条目用 `--refresh <ID>`。
4. **逐条核对 `changes.json`**，重点看 `needsReview`：无法确定落点的潜能、缺技能组的干员、三件套原文、零伤害技能。拿不准的去机制执行数据里查，查到就写成结论，查不到才记进「待游戏实测」。
5. **补手挂机制**：新角色的特殊机制，按已有的做法（例：殷雷引爆、笔意结算、源石结晶·碎裂）加成可手挂的 Buff 或额外伤害段。
6. **审计**：`npm run data:ake-audit -- --ake … --candidate … --published … --timeline-baseline-root … --rehearsal --changes …`。逐条确认差异都是预期的，旧排轴结果只在有意修正处变化。
7. **图片**：按 `image-plan.json` 校验新图，合并进完整图库。
8. 交给 `dmg-knowledge-pack` 生成对外资料。

## 质控关卡 A（负责人判定）

- 审计差异全部有来源、有理由；
- 新角色的每个技能、天赋、潜能都有对应按钮或明确写明「不影响伤害」；
- 随机抽 10 条和原表核对；
- 回执按「原因、修法、要不要用户拍板」写每个问题。

## 已知的坑

- 工作台旧数据曾把段位填错位（安塔尔交换电流首段填成第二段的值），导入后要逐段核对，不只看合计。
- 技能倍率有的按普攻等级、有的按战技等级读（提弗洛斯空射按战技等级），对照原表的技能 ID 确认。
- 示例配装的配件槽要按槽名写，不按位置。

## 发布总审计

发布前运行 `npm run pipeline:audit -- --candidate <发布 ZIP 或资源版本>`，其余参数见仓库 `AGENTS.md` 的质控一节。`changes.json` 的 `pipelineApproval` 记录候选和正式资料的 SHA-256、核准的数据字段差异与历史排轴差异，和导包报告逐项一致。总表和日志写到仓库外 `../releases/audit/<资源版本>/`，发布回执附链接。
