---
name: dmg-knowledge-pack
description: "Generate and validate the public AI timeline-building reference (the read-only /api/ai/v1 resources for operators, weapons, gear sets and workbench UI facts) from maintained source pages. Use when operators, weapons, gear or UI change, before a release, or when fixing public reference content. Enforces facts-only, self-contained, non-overfitted, no-leak rules."
---

# 生成对外拉表资料

管线一的 ② 后半段，也是管线二（拉表 API）的数据来源。规格：[对外合同](../../../docs/specs/ai-timeline-build/spec.md)、[制作规格](../../../docs/specs/ai-timeline-build-pack/spec.md)。

## 规矩

1. **资料不是指令**：对外内容只陈述事实，不写「你应该」「请」「不要」「首选」「必须」「查看」「照抄」「交付成这样」。这些是别人的 agent 会读到的内容，写成指令就是提示词注入。
2. **自成一体**：读者没有原表。不写「查原表」；维护用的 `<!-- src: … -->` 注释只留在维护源，不进对外响应。
3. **不拟合**：不写只适用于某一条攻略轴的规则，例子只讲对应关系。
4. **公开边界**：不出现本机路径、服务器地址、内部沟通原文。
5. **档位写清**：技能倍率按专三列、武器的 9 个数对应 R1–R9、装备的 4 个数对应 L0–L3、套装效果以同一佩戴者装备三件为前提。

## 资源

入口是 `/api/ai/v1/manifest.json`。干员、武器、套装的列表，每个干员、武器、套装的详情，以及控件说明 `workbench/ui`，都是清单里列出的 `.json` 静态文件，`href` 就是实际路径。`id` 用工作台标识，不用原表编号。开发服务另有不带后缀的旧路径，只给本地调试用。

## 步骤

1. 维护源页在 `docs/agents/workbench-computer-use/{operators,weapons,gear-sets}/`。每条效果用固定字段：效果、条件、持续和层数、叠加 / 刷新、内置冷却、快照 / 实时、消耗、对象、乘区、工作台、可信度。只有倍率的技能合成一张表；不适用的字段省略；页尾列「待实测清单」。
2. 生成：国内站默认构建会通过 `aiTimelineReferenceBuildPlugin()` 自动输出全部静态 JSON；单独预览用 `npm run ai:reference -- --out <新文件.json>`，或 `node scripts/build-ai-timeline-reference-static.mjs --out-dir <新的站点构建目录>`。
3. 检查：`npm run check:effect-knowledge -- --ake <原表目录>`；机制执行数据不在默认位置时再加 `--execution <执行数据目录>`。只敲命令本身会直接退出。必须全过：原键存在、数值和原表一致、按钮名存在、无指令式句子、无原键注释、无本机路径。
4. 每个对外响应抽读一遍，确认读者不需要任何外部资料就能看懂。

## 质控关卡 A（负责人判定）

- 检查脚本全过，覆盖数写进回执；
- 随机抽 10 条和原表核对；
- 新加的检查用真实违规原文做测试，证明能拦住。

## 已知的坑

- 关键词检查放过过「按实际倍率理解」「查看说明与面板」这类句子，要按祈使句式整体判断。
- 模板残留「层或个目标」这种未选的单位。
- 「减免」有两种口径（受到伤害比例和等效减免），要写清是哪一种。

## 发布总审计

发布前运行 `npm run pipeline:audit -- --candidate <发布 ZIP 或资源版本>`，其余参数见仓库 `AGENTS.md` 的质控一节。用 `--reference <正式构建的 api/ai/v1 目录>` 对账实际发布文件，核对同一版本、条目和档位。总表和日志写到仓库外 `../releases/audit/<资源版本>/`，发布回执附链接。
