---
name: dmg-axis-qc
description: "Quality-check the workbench and its public AI reference by having a fresh zero-context sub-agent rebuild a rotation from a player's guide using only the public reference and the full accessibility tree, then triage missed damage, wrong Buffs and misoperations. Use after data or UI changes, for new operators, and before releases."
---

# 零上下文自动对轴质检

管线一的 ④，也是检验管线二（拉表 API）能不能用的方法。约定见 [`docs/specs/lts-2.0/e2e.md`](../../../docs/specs/lts-2.0/e2e.md)。

## 怎么跑

1. **准备材料**（开跑前一次给齐，中途不补）：
   - 用户给的手写攻略原件（字幕、文字稿、轴表），**不要给我们自己整理的摘要**；
   - 拉表资料的入口 `/api/ai/v1/manifest.json`（列表和详情都是清单里列出的 `.json` 文件）；
   - 从当前构建采集的完整无障碍树（选队、配置、排轴、技能详情、Buff、异常、报表、存档各页）。
2. **新开一个零上下文子 agent** 全程执行。从空工作区开始，记录地址、构建号、资料版本、网页缩放。
3. **一个浏览器只跑一个 agent**；要并行，每个 agent 用独立的浏览器空间。
4. 跑完收：最终排轴存档、报表截图、逐卡挂法和读回、原始会话日志。

## 参考答案

- 参考轴、历史报表**只用来定位差异，不是标准答案**。
- 用来调资料的轴和用来测试的轴分开；明河三条轴已被用来调过资料，属于开发集。
- 腐蚀秒数、跳数、暴击这类攻略没给的，不作门槛。

## 怎么判（负责人判定，质控关卡 B）

**重点只看三类致命问题**：

| 类别 | 例子 |
|---|---|
| 漏算 | 管理员击碎结晶的 400% 没算进去 |
| 错挂 | 零潜干员挂了五潜效果；形态不符还挂了形态专属 Buff；Buff 串到别的命中 |
| 误操作 | 点已选中的档位导致退档；找错控件；保存未完成就读报表 |

每个问题写三件事：**原因、修法、要不要用户拍板**（是 / 否问题），并归到一类：资料没写清 → 改资料；页面控件问题 → 改界面；agent 自己的错 → 记录；只能游戏实测 → 记进 `待游戏实测.md`。不许只写「待确认」。

操作快慢、和历史参考差多少，只当线索。

## 已知的坑

- 画布节点不接受普通拖放，要在画布坐标上用后台网页鼠标松开。
- 可叠层 Buff 加上时默认满层。
- 特殊导电是一张快照、两条同值易伤（物理和法术），先选等级和来源再创建，建好后不随表单变化。

## 发布总审计

发布前运行 `npm run pipeline:audit -- --candidate <发布 ZIP 或资源版本>`，其余参数见仓库 `AGENTS.md` 的质控一节。用 `--guides <xlsx / SRT 配对清单>` 检查手写攻略。清单为 `[{"xlsx":"轴表.xlsx","srt":"口播.srt"}]`，每对路径相对清单；缺配装只警告。总表和日志写到仓库外 `../releases/audit/<资源版本>/`，发布回执附链接。
